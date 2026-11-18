import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { joinSession, createCanvas, CanvasError } from "@github/copilot-sdk/extension";
import { createExplorer } from "./explorer.mjs";
import { queueFindingPrompt, queueOpenFindingsPrompt } from "./finding-prompt.mjs";

const servers = new Map();
// TODO : HARD CODED PATH TGRALL
const defaultRepoPath = "/Users/tgrall/Projects/perso-copilot/windr-next";
const assets = new Map(await Promise.all([
    ["", "index.html", "text/html"],
    ["entire-lockup-black.svg", "entire-lockup-black.svg", "image/svg+xml"],
    ["entire-lockup-white.svg", "entire-lockup-white.svg", "image/svg+xml"],
    ["entire-symbol-dark-icon.svg", "entire-symbol-dark-icon.svg", "image/svg+xml"],
    ["entire-symbol-light-icon.svg", "entire-symbol-light-icon.svg", "image/svg+xml"],
    ["trail-ui.mjs", "trail-ui.mjs", "text/javascript"],
    ["finding-link.mjs", "finding-link.mjs", "text/javascript"],
    ["timeline.mjs", "timeline.mjs", "text/javascript"],
    ["trail.css", "trail.css", "text/css"],
    ["sessions-ui.mjs", "sessions-ui.mjs", "text/javascript"],
    ["sessions.css", "sessions.css", "text/css"],
    ["loader.mjs", "loader.mjs", "text/javascript"],
    ["loader.css", "loader.css", "text/css"],
    ["markdown.mjs", "markdown.mjs", "text/javascript"],
    ["vendor/markdown-it.mjs", "vendor/markdown-it.mjs", "text/javascript"],
].map(async ([route, file, type]) => [route, { type, body: await readFile(new URL(file, import.meta.url)) }])));

async function startServer(repoPath, send) {
    const explorer = createExplorer(repoPath);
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
        if (route === "fix-finding" || route === "fix-open-findings") {
            res.setHeader("Content-Type", "application/json; charset=utf-8");
            try {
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
    return { server, explorer, url: `http://127.0.0.1:${server.address().port}/${token}/` };
}

const canvas = createCanvas({
    id: "entire",
    displayName: "Entire",
    description: "Browse Entire checkpoints, sessions, trails, and brain status for a repository.",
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
    }],
    open: async ({ instanceId }) => {
        let entry = servers.get(instanceId);
        if (!entry) {
            entry = await startServer(defaultRepoPath, options => session.send(options));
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
canvas.declaration.icon = ".github/extensions/entire/entire-tab-icon.png";

const session = await joinSession({
    canvases: [canvas],
});
