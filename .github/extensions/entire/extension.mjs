import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { access, readFile } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import { createExplorer, locateEntire } from "./explorer.mjs";
import { createBrainViewer, shellQuote } from "./brain.mjs";
import { queueFindingPrompt, queueOpenFindingsPrompt } from "./finding-prompt.mjs";
import { createNavigation, navigationActions } from "./navigation.mjs";
import { createSearchQueue } from "./search.mjs";
import { setupActions, setupCommand } from "./setup-actions.mjs";

const servers = new Map();
const brainViewers = new Map();
const setupTerminalIds = new Map();
const setupTerminalsInFlight = new Set();
const killViewers = () => { for (const viewer of brainViewers.values()) viewer.kill(); };
process.once("exit", killViewers);
process.once("SIGTERM", () => { killViewers(); process.exit(0); });

async function exists(path) {
    try { await access(path); return true; }
    catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
        throw error;
    }
}

async function hasOtherProjectExtension(cwd, entryPath) {
    let root = cwd;
    while (!await exists(join(root, ".git"))) {
        const parent = dirname(root);
        if (parent === root) { root = cwd; break; }
        root = parent;
    }
    for (const entry of ["extension.mjs", "extension.cjs", "extension.js"]) {
        const projectEntry = join(root, ".github", "extensions", "entire", entry);
        if (await exists(projectEntry)) return resolve(projectEntry) !== resolve(entryPath);
    }
    return false;
}

const assets = new Map(await Promise.all([
    ["", "index.html", "text/html"],
    ["entire-lockup-black.svg", "entire-lockup-black.svg", "image/svg+xml"],
    ["entire-lockup-white.svg", "entire-lockup-white.svg", "image/svg+xml"],
    ["entire-symbol-dark-icon.svg", "entire-symbol-dark-icon.svg", "image/svg+xml"],
    ["entire-symbol-light-icon.svg", "entire-symbol-light-icon.svg", "image/svg+xml"],
    ["trail-ui.mjs", "trail-ui.mjs", "text/javascript"],
    ["trail-metadata.mjs", "trail-metadata.mjs", "text/javascript"],
    ["finding-link.mjs", "finding-link.mjs", "text/javascript"],
    ["timeline.mjs", "timeline.mjs", "text/javascript"],
    ["trail.css", "trail.css", "text/css"],
    ["sessions-ui.mjs", "sessions-ui.mjs", "text/javascript"],
    ["sessions.css", "sessions.css", "text/css"],
    ["session-transcript.mjs", "session-transcript.mjs", "text/javascript"],
    ["session-transcript-ui.mjs", "session-transcript-ui.mjs", "text/javascript"],
    ["session-transcript.css", "session-transcript.css", "text/css"],
    ...["claude", "gemini", "amp", "codex", "opencode", "copilot", "pi", "cursor", "droid", "kiro", "antigravity", "goose"]
        .map(name => [`agent-${name}.svg`, `agent-${name}.svg`, "image/svg+xml"]),
    ["external-link.mjs", "external-link.mjs", "text/javascript"],
    ["filter-ui.mjs", "filter-ui.mjs", "text/javascript"],
    ["filters.css", "filters.css", "text/css"],
    ["brain-ui.mjs", "brain-ui.mjs", "text/javascript"],
    ["brain.css", "brain.css", "text/css"],
    ["search-ui.mjs", "search-ui.mjs", "text/javascript"],
    ["search.css", "search.css", "text/css"],
    ["setup-ui.mjs", "setup-ui.mjs", "text/javascript"],
    ["setup-actions.mjs", "setup-actions.mjs", "text/javascript"],
    ["shell.mjs", "shell.mjs", "text/javascript"],
    ["setup.css", "setup.css", "text/css"],
    ["loader.mjs", "loader.mjs", "text/javascript"],
    ["loader.css", "loader.css", "text/css"],
    ["markdown.mjs", "markdown.mjs", "text/javascript"],
    ["vendor/markdown-it.mjs", "vendor/markdown-it.mjs", "text/javascript"],
].map(async ([route, file, type]) => [route, { type, body: await readFile(new URL(file, import.meta.url)) }])));

async function startServer(repoPath, send) {
    const explorer = createExplorer(repoPath);
    const defaultSetupTerminalId = `entire-setup-${createHash("sha256").update(repoPath).digest("hex").slice(0, 24)}`;
    const currentSetupTerminalId = () => setupTerminalIds.get(repoPath) ?? defaultSetupTerminalId;
    async function setupTerminalOpen() {
        const { openCanvases } = await session.rpc.canvas.listOpen();
        return openCanvases.some(canvas => canvas.instanceId === currentSetupTerminalId() && canvas.canvasId === "terminal");
    }
    let brainViewer = brainViewers.get(repoPath);
    if (!brainViewer) {
        brainViewer = createBrainViewer(repoPath, locateEntire);
        brainViewers.set(repoPath, brainViewer);
    }
    const navigation = createNavigation(explorer);
    const search = createSearchQueue((route, params) => explorer.read(route, params), send);
    const token = randomBytes(24).toString("hex");
    const server = createServer(async (req, res) => {
        const url = new URL(req.url, "http://localhost");
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        if (!url.pathname.startsWith(`/${token}/`)) {
            res.writeHead(404).end();
            return;
        }
        const route = url.pathname.slice(token.length + 2);
        if (route === "setup-terminal") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            if (req.method !== "POST" || req.headers["x-entire-canvas-action"] !== route) {
                res.writeHead(405).end(JSON.stringify({ error: "Use the setup guide to open a project terminal." }));
                return;
            }
            try {
                const params = Object.fromEntries(url.searchParams);
                if (Object.keys(params).some(key => !["action", "repository", "backup", "title", "confirmed", "newTerminal"].includes(key))) {
                    throw new Error("Unsupported setup parameter.");
                }
                const action = params.action ?? "terminal";
                setupCommand(action, params, { platform: process.platform });
                const definition = setupActions[action];
                if (definition.confirmation && params.confirmed !== "true") {
                    throw new Error("Review and confirm this action in the setup guide before running it.");
                }
                const cli = definition.cli === false ? undefined : await locateEntire();
                const command = setupCommand(action, params, { platform: process.platform, cli });
                const environment = cli && isAbsolute(cli) ? `export PATH=${shellQuote(dirname(cli))}:"$PATH" && ` : "";
                if (setupTerminalsInFlight.has(repoPath)) throw new Error("Another tutorial command is opening. Wait for it before continuing.");
                setupTerminalsInFlight.add(repoPath);
                try {
                    const setupTerminalId = params.newTerminal === "true"
                        ? `${defaultSetupTerminalId}-${randomBytes(6).toString("hex")}`
                        : currentSetupTerminalId();
                    await session.rpc.canvas.open({
                        canvasId: "terminal", instanceId: setupTerminalId,
                        input: {
                            title: "Entire setup",
                            command: `cd ${shellQuote(repoPath)}${command ? ` && ${environment}${command}` : ""}`,
                        },
                    });
                    setupTerminalIds.set(repoPath, setupTerminalId);
                    res.end(JSON.stringify({ opened: true, action }));
                } finally {
                    setupTerminalsInFlight.delete(repoPath);
                }
            } catch (error) {
                res.writeHead(400).end(JSON.stringify({ error: error.message }));
            }
            return;
        }
        if (route === "search" || route === "send-search") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            try {
                const params = Object.fromEntries(url.searchParams);
                if (route === "send-search") {
                    const { status, body } = await search.queue(req, params);
                    res.writeHead(status).end(JSON.stringify(body));
                } else if (req.method === "GET") {
                    res.end(JSON.stringify(await search.search(params)));
                } else {
                    res.writeHead(405).end(JSON.stringify({ error: "Use GET to search." }));
                }
            } catch (error) {
                res.writeHead(route === "send-search" ? 502 : 400).end(JSON.stringify({
                    error: route === "send-search"
                        ? "Copilot did not confirm that the prompt was queued. Check the conversation before retrying."
                        : error.message,
                }));
            }
            return;
        }
        if (route === "navigation" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
                .end(JSON.stringify(navigation.snapshot()));
            return;
        }
        if (route === "brain-viewer" && req.method === "GET") {
            res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(brainViewer.state()));
            return;
        }
        if (["brain-view", "brain-stop", "brain-dash", "brain-run"].includes(route)) {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            if (req.method !== "POST" || req.headers["x-entire-canvas-action"] !== route) {
                res.writeHead(405).end(JSON.stringify({ error: "Use the Brain canvas controls for this action." }));
                return;
            }
            try {
                let result;
                if (route === "brain-view") {
                    result = await brainViewer.start();
                    await session.rpc.canvas.open({
                        canvasId: "browser", instanceId: "entire-brain-viewer",
                        input: { url: result.url, title: "Entire Brain" },
                    });
                } else if (route === "brain-stop") {
                    result = await brainViewer.stop();
                } else if (route === "brain-dash") {
                    const cli = await locateEntire();
                    await session.rpc.canvas.open({
                        canvasId: "terminal", instanceId: `entire-brain-dash-${randomBytes(6).toString("hex")}`,
                        input: { title: "Entire Brain dashboard", command: `cd ${shellQuote(repoPath)} && ${shellQuote(cli)} brain dash` },
                    });
                    result = { opened: true };
                } else {
                    let body = "";
                    for await (const chunk of req) {
                        body += chunk;
                        if (Buffer.byteLength(body) > 40000) throw new Error("Brain request is too large.");
                    }
                    const params = JSON.parse(body);
                    result = await explorer.read("brain-command", params);
                }
                res.end(JSON.stringify(result));
            } catch (error) {
                res.writeHead(400).end(JSON.stringify({ error: error.message }));
            }
            return;
        }
        if (route === "fix-finding" || route === "fix-open-findings") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            try {
                if (route === "brain-command") throw new Error("Use the Brain command form.");
                const { status, body } = route === "fix-open-findings"
                    ? await queueOpenFindingsPrompt(req, Object.fromEntries(url.searchParams), send)
                    : await queueFindingPrompt(req, url.searchParams.get("id"), send, url.searchParams.get("description"));
                res.writeHead(status).end(JSON.stringify(body));
            } catch {
                res.writeHead(502).end(JSON.stringify({ error: "Copilot did not confirm that the prompt was queued. Check the conversation before retrying." }));
            }
            return;
        }
        if (req.method !== "GET") {
            res.writeHead(404).end();
            return;
        }
        const asset = assets.get(route);
        if (asset) {
            res.setHeader("Content-Type", `${asset.type}; charset=utf-8`);
            res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' https://avatars.githubusercontent.com; connect-src 'self'; base-uri 'none'");
            res.end(asset.body);
            return;
        }
        try {
            const result = await explorer.read(route, Object.fromEntries(url.searchParams));
            if (route === "setup-progress") result.terminalOpen = await setupTerminalOpen();
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            res.end(JSON.stringify(result));
        } catch (error) {
            res.writeHead(400, { "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ error: error.message }));
        }
    });
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    return { repoPath, server, explorer, navigation, url: `http://127.0.0.1:${server.address().port}/${token}/` };
}

const canvas = createCanvas({
    id: "entire",
    displayName: "Entire",
    description: "Search and browse Entire checkpoints and sessions; explore trails, findings, and brain status with native detail navigation.",
    inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
    },
    actions: [{
        name: "refresh",
        description: "Read the repository status and checkpoints.",
        inputSchema: { type: "object", properties: {}, additionalProperties: false },
        handler: async ({ instanceId }) => {
            const entry = servers.get(instanceId);
            if (!entry) throw new CanvasError("not_open", "The Entire canvas is not open.");
            return entry.explorer.overview();
        },
    }, ...navigationActions.map(action => ({
        ...action,
        handler: async ({ instanceId, input }) => {
            const entry = servers.get(instanceId);
            if (!entry) throw new CanvasError("not_open", "The Entire canvas is not open.");
            try {
                return await entry.navigation.invoke(action.name, input);
            } catch (error) {
                throw new CanvasError("navigation_failed", error.message);
            }
        },
    }))],
    open: async ({ instanceId, session: context }) => {
        const repoPath = context?.workingDirectory ?? (await session.rpc.metadata.snapshot()).workingDirectory;
        if (typeof repoPath !== "string" || !isAbsolute(repoPath)) {
            throw new CanvasError("no_project", "Open Entire from a Copilot project session with an absolute working directory.");
        }
        let entry = servers.get(instanceId);
        if (entry && entry.repoPath !== repoPath) {
            await new Promise((resolve, reject) => entry.server.close(error => error ? reject(error) : resolve()));
            servers.delete(instanceId);
            entry = undefined;
        }
        if (!entry) {
            entry = await startServer(repoPath, options => session.send(options));
            servers.set(instanceId, entry);
        }
        return { title: "Entire", url: entry.url };
    },
    onClose: async ({ instanceId }) => {
        const entry = servers.get(instanceId);
        if (entry) {
            servers.delete(instanceId);
            await new Promise((resolve, reject) => entry.server.close((error) => error ? reject(error) : resolve()));
        }
    },
});
canvas.declaration.icon = "entire-tab-icon.png";

const navigationGuidance = "When the user asks to open or show an Entire trail, session, checkpoint, or change findings, " +
    "use the native Entire canvas (canvasId \"entire\"): open it with open_canvas if needed, then call " +
    "invoke_canvas_action with open_trail {number, change?}, open_session {sessionId}, open_checkpoint {id}, " +
    "or show_findings {repository, change, status}. Do not use the Browser canvas or Entire.com URLs for these requests.";

// A reload can start both scopes, so prefer the project copy when present.
const useProjectExtension = await hasOtherProjectExtension(process.cwd(), fileURLToPath(import.meta.url));
const session = await joinSession({
    canvases: useProjectExtension ? [] : [canvas],
    hooks: useProjectExtension ? {} : {
        onSessionStart: async () => ({ additionalContext: navigationGuidance }),
        onUserPromptSubmitted: async ({ prompt }) =>
            /\b(trail|session|checkpoint|finding)s?\b/i.test(prompt ?? "") ? { additionalContext: navigationGuidance } : undefined,
    },
});
