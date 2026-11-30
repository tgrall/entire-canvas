import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { createHash, randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { shellQuote } from "../brain.mjs";
import { createNavigation, navigationActions } from "../navigation.mjs";
import { createSearchQueue } from "../search.mjs";
import { setupActions, setupCommand } from "../setup-actions.mjs";

const sourceUrl = new URL("../extension.mjs", import.meta.url);
const source = (await readFile(sourceUrl, "utf8")).replace(/^import [^\n]+;\r?\n/gm, "");

async function fixture(t, { cwd = process.cwd(), entryUrl = sourceUrl, cliAvailable = true, beforeOpen = async () => {} } = {}) {
    const servers = [], terminals = [], viewers = new Map(), openCanvases = new Map();
    let metadataDirectory = "/project/from-session";
    let registration;
    class CanvasError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }
    const session = {
        send: async () => {},
        rpc: {
            metadata: { snapshot: async () => ({ workingDirectory: metadataDirectory }) },
            canvas: {
                open: async input => { await beforeOpen(input); terminals.push(input); openCanvases.set(input.instanceId, input); },
                listOpen: async () => ({ openCanvases: [...openCanvases.values()] }),
            },
        },
    };
    t.after(async () => {
        await Promise.all(servers.filter(server => server.listening).map(server => new Promise((resolve, reject) =>
            server.close(error => error ? reject(error) : resolve()))));
    });
    const canvas = await runInNewContext(`(async () => { ${source.replaceAll("import.meta.url", JSON.stringify(entryUrl.href))}\nreturn canvas; })()`, {
        createServer: handler => { const server = createServer(handler); servers.push(server); return server; },
        createHash, randomBytes, access, dirname, isAbsolute, join, resolve, fileURLToPath, URL, Buffer,
        readFile: url => readFile(new URL(relative(dirname(fileURLToPath(entryUrl)), fileURLToPath(url)), sourceUrl)),
        process: { cwd: () => cwd, platform: process.platform, once() {} },
        createCanvas: options => ({ ...options, declaration: {} }),
        joinSession: async options => { registration = options; return session; },
        CanvasError, createNavigation, navigationActions, createSearchQueue, shellQuote, setupActions, setupCommand,
        locateEntire: async () => {
            if (!cliAvailable) throw new Error("Entire CLI not found.");
            return "/bin/entire";
        },
        createExplorer: repoPath => ({ overview: async () => ({ repoPath }), read: async () => ({ repoPath }) }),
        createBrainViewer: repoPath => {
            const viewer = { state: () => ({ repoPath }), start: async () => ({ url: "http://127.0.0.1:1234" }), kill() {} };
            viewers.set(repoPath, viewer);
            return viewer;
        },
    });
    const open = (instanceId, workingDirectory) => canvas.open({
        instanceId, ...(workingDirectory === undefined ? {} : { session: { workingDirectory } }),
    });
    return { canvas, open, registration, servers, terminals, viewers, openCanvases, setDirectory: directory => { metadataDirectory = directory; } };
}

test("canvas icon resolves relative to the installed extension", async t => {
    const { canvas } = await fixture(t);
    assert.equal(canvas.declaration.icon, "assets/entire-tab-icon.png");
    assert.ok((await readFile(new URL(canvas.declaration.icon, sourceUrl))).length > 0);
});

test("canvas serves the packaged UI, its module imports, and image assets under the token path", async t => {
    const { open } = await fixture(t);
    const { url } = await open("package", "/project/current");
    const visited = new Set();
    async function readResource(resource) {
        const target = new URL(resource);
        assert.ok(target.href.startsWith(url), `Resource escaped the canvas: ${target.href}`);
        if (visited.has(target.href)) return;
        visited.add(target.href);
        const response = await fetch(target);
        assert.equal(response.status, 200, target.href);
        const type = response.headers.get("content-type");
        if (!type.startsWith("text/")) return;
        const body = await response.text();
        const imports = [...body.matchAll(/\bfrom\s+["'](\.[^"']+)["']/g)].map(match => match[1]);
        const assets = type.startsWith("text/html")
            ? [...body.matchAll(/(?:src|href)=["'](\.[^"']+)["']/g)].map(match => match[1]) : [];
        await Promise.all([...imports, ...assets].map(path => readResource(new URL(path, target))));
    }
    await readResource(url);
    for (const asset of await readdir(new URL("../assets/", import.meta.url))) {
        if (asset.endsWith(".svg")) await readResource(new URL(`assets/${asset}`, url));
    }
    for (const path of ["ui/vendor/markdown-it.mjs", "session-transcript.mjs", "setup-actions.mjs", "shell.mjs"]) {
        assert.ok(visited.has(new URL(path, url).href), `Missing dependency: ${path}`);
    }
});

test("user extension yields to the project copy, including from a worktree subdirectory", async t => {
    const root = await mkdtemp(join(tmpdir(), "entire-scope-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const projectEntry = join(root, ".github", "extensions", "entire", "extension.mjs");
    const nested = join(root, "nested");
    await mkdir(dirname(projectEntry), { recursive: true });
    await mkdir(nested);
    await writeFile(join(root, ".git"), "gitdir: /worktree");
    await writeFile(projectEntry, "");

    const global = await fixture(t, { cwd: nested, entryUrl: pathToFileURL(join(root, "user", "extension.mjs")) });
    assert.equal(global.registration.canvases.length, 0);
    assert.equal(global.registration.hooks.onSessionStart, undefined);

    const project = await fixture(t, { cwd: nested, entryUrl: pathToFileURL(projectEntry) });
    assert.equal(project.registration.canvases.length, 1);
    assert.equal(typeof project.registration.hooks.onSessionStart, "function");
});

test("user extension registers when the current project has no local copy", async t => {
    const root = await mkdtemp(join(tmpdir(), "entire-scope-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    await mkdir(join(root, ".git"));
    const global = await fixture(t, { cwd: root, entryUrl: pathToFileURL(join(root, "user", "extension.mjs")) });
    assert.equal(global.registration.canvases.length, 1);
    assert.equal(typeof global.registration.hooks.onSessionStart, "function");
});

test("canvas explorers, Brain viewers and terminals use the opening session's project", async t => {
    const { canvas, open, terminals, viewers } = await fixture(t);
    const path = "/project/current's worktree";
    const current = await open("current", path);
    const other = await open("other", "/project/other");
    for (const [view, expected] of [[current, path], [other, "/project/other"]]) {
        assert.equal((await (await fetch(`${view.url}overview`)).json()).repoPath, expected);
        assert.equal((await (await fetch(`${view.url}brain-viewer`)).json()).repoPath, expected);
    }
    const refresh = canvas.actions.find(action => action.name === "refresh");
    assert.equal((await refresh.handler({ instanceId: "current" })).repoPath, path);
    await open("another-current", path);
    assert.equal(viewers.size, 2);
    const setupUrl = `${current.url}setup-terminal?repoPath=/project/unrelated`;
    assert.equal((await fetch(setupUrl)).status, 405);
    assert.equal((await fetch(setupUrl, { method: "POST" })).status, 405);
    assert.equal(terminals.length, 0);
    const options = { method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" } };
    assert.equal((await fetch(setupUrl, options)).status, 400);
    const setup = await fetch(`${current.url}setup-terminal`, options);
    assert.equal(setup.status, 200);
    assert.equal(terminals[0].canvasId, "terminal");
    assert.equal(terminals[0].input.command, `cd ${shellQuote(path)}`);
    const dashboard = await fetch(`${current.url}brain-dash`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "brain-dash" },
    });
    assert.equal(dashboard.status, 200);
    assert.equal(terminals[1].input.command, `cd ${shellQuote(path)} && '/bin/entire' brain dash`);
});

test("setup actions validate arguments and execute only fixed commands in the session project without consent flags", async t => {
    const { open, terminals } = await fixture(t);
    const view = await open("setup", "/project/current's worktree");
    const post = params => fetch(`${view.url}setup-terminal?${new URLSearchParams(params)}`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    for (const params of [
        { action: "constructor" }, { action: "terminal", command: "untrusted" },
        { action: "connect", repository: "/gh/acme/../other" },
        { action: "connect", repository: "/gh/acme/widget", backup: "origin" },
        { action: "trail", title: "" },
    ]) assert.equal((await post(params)).status, 400);
    assert.equal(terminals.length, 0);
    const title = "Don't lose $HOME; keep `literal` text";
    assert.equal((await post({ action: "trail", title })).status, 200);
    assert.equal(terminals[0].input.command,
        `cd '/project/current'\\''s worktree' && export PATH='/bin':"$PATH" && '/bin/entire' trail create ${shellQuote(`--title=${title}`)}`);
    assert.equal((await post({ action: "connect", repository: "/et/acme/widget", backup: "github" })).status, 200);
    assert.match(terminals[1].input.command, /git remote rename origin 'github' && '\/bin\/entire' repo remote add origin '\/et\/acme\/widget'/);
    assert.equal((await post({ action: "push" })).status, 200);
    assert.match(terminals[2].input.command, /&& git push -u origin HEAD$/);
});

test("the installer opens without locating a missing CLI", async t => {
    const { open, terminals } = await fixture(t, { cliAvailable: false });
    const view = await open("install", "/project");
    const response = await fetch(`${view.url}setup-terminal?action=install-script`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    assert.equal(response.status, ["darwin", "linux"].includes(process.platform) ? 200 : 400);
    if (response.ok) assert.match(terminals[0].input.command, /^cd '\/project' && bash -o pipefail/);
});

test("tutorial actions reuse the open project terminal across panels without extra confirmation", async t => {
    const { open, terminals, openCanvases } = await fixture(t);
    const first = await open("first", "/project/one");
    const second = await open("second", "/project/one");
    const other = await open("other", "/project/two");
    const post = (view, params) => fetch(`${view.url}setup-terminal?${new URLSearchParams(params)}`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    assert.equal((await (await fetch(`${first.url}setup-progress`)).json()).terminalOpen, false);
    assert.equal((await post(first, { action: "version" })).status, 200);
    assert.equal((await (await fetch(`${second.url}setup-progress`)).json()).terminalOpen, true);
    assert.equal((await post(second, { action: "enable" })).status, 200);
    assert.equal(terminals[0].instanceId, terminals[1].instanceId);
    assert.equal(terminals[1].input.command, "cd '/project/one' && export PATH='/bin':\"$PATH\" && '/bin/entire' enable");
    assert.equal((await post(other, { action: "version" })).status, 200);
    assert.notEqual(terminals[0].instanceId, terminals[2].instanceId);
    openCanvases.delete(terminals[0].instanceId);
    assert.equal((await post(first, { action: "version" })).status, 200);
    assert.equal(terminals[0].instanceId, terminals[3].instanceId);
});

test("the default tutorial terminal identity survives extension reloads", async t => {
    const options = { method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" } };
    const first = await fixture(t);
    const firstView = await first.open("first", "/project/one");
    assert.equal((await fetch(`${firstView.url}setup-terminal?action=version`, options)).status, 200);
    const reloaded = await fixture(t);
    const secondView = await reloaded.open("second", "/project/one");
    assert.equal((await fetch(`${secondView.url}setup-terminal?action=enable`, options)).status, 200);
    assert.equal(first.terminals[0].instanceId, reloaded.terminals[0].instanceId);
});

test("an explicitly new tutorial terminal becomes the current terminal for every project panel", async t => {
    const { open, terminals, openCanvases } = await fixture(t);
    const first = await open("first", "/project/one");
    const second = await open("second", "/project/one");
    const other = await open("other", "/project/two");
    const post = (view, params = {}) => fetch(`${view.url}setup-terminal?${new URLSearchParams({ action: "version", ...params })}`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    assert.equal((await post(first)).status, 200);
    assert.equal((await post(other)).status, 200);
    assert.equal((await post(second, { newTerminal: "true" })).status, 200);
    const currentId = terminals[2].instanceId;
    assert.notEqual(currentId, terminals[0].instanceId);
    assert.equal((await post(first)).status, 200);
    assert.equal(terminals[3].instanceId, currentId);
    assert.equal((await post(other, { newTerminal: "false" })).status, 200);
    assert.equal(terminals[4].instanceId, terminals[1].instanceId);
    openCanvases.delete(currentId);
    assert.equal((await (await fetch(`${first.url}setup-progress`)).json()).terminalOpen, false);
    const third = await open("third", "/project/one");
    assert.equal((await post(third, { newTerminal: "false" })).status, 200);
    assert.equal(terminals[5].instanceId, currentId);
    assert.equal((await (await fetch(`${second.url}setup-progress`)).json()).terminalOpen, true);
    assert.equal((await post(second, { newTerminal: "true" })).status, 200);
    assert.notEqual(terminals[6].instanceId, currentId);
    assert.equal((await post(third)).status, 200);
    assert.equal(terminals[7].instanceId, terminals[6].instanceId);
});

test("overlapping tutorial actions cannot open or send two commands at once", async t => {
    let release, started;
    const entered = new Promise(resolve => { started = resolve; });
    const wait = new Promise(resolve => { release = resolve; });
    t.after(() => release());
    const { open, terminals } = await fixture(t, { beforeOpen: async input => {
        if (input.input.command.includes("'/project/one'")) { started(); await wait; }
    } });
    const first = await open("first", "/project/one");
    const second = await open("second", "/project/one");
    const other = await open("other", "/project/two");
    const options = { method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" } };
    const pending = fetch(`${first.url}setup-terminal?action=version&newTerminal=true`, options);
    await entered;
    for (const suffix of ["", "&newTerminal=true"]) {
        const response = await fetch(`${second.url}setup-terminal?action=enable${suffix}`, options);
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /Another tutorial command/);
    }
    assert.equal((await fetch(`${other.url}setup-terminal?action=version`, options)).status, 200);
    release();
    assert.equal((await pending).status, 200);
    assert.equal(terminals.length, 2);
    assert.equal((await fetch(`${second.url}setup-terminal?action=enable`, options)).status, 200);
    assert.equal(terminals[2].instanceId, terminals[1].instanceId);
});

test("failed terminal launches report errors, retain the current terminal and release the project lock", async t => {
    let fail = false;
    const { open, terminals } = await fixture(t, { beforeOpen: async () => {
        if (fail) throw new Error("Terminal could not open.");
    } });
    const view = await open("first", "/project/one");
    const post = params => fetch(`${view.url}setup-terminal?${new URLSearchParams({ action: "version", ...params })}`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    assert.equal((await post({})).status, 200);
    fail = true;
    const response = await post({ newTerminal: "true" });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "Terminal could not open.");
    fail = false;
    assert.equal((await post({})).status, 200);
    assert.equal(terminals.length, 2);
    assert.equal(terminals[1].instanceId, terminals[0].instanceId);
});

test("canvas uses session metadata when context is absent and never guesses a project", async t => {
    const { open, setDirectory, servers } = await fixture(t);
    const view = await open("fallback");
    assert.equal((await (await fetch(`${view.url}overview`)).json()).repoPath, "/project/from-session");
    setDirectory(undefined);
    await assert.rejects(open("missing"), error => error.code === "no_project");
    await assert.rejects(open("relative", "./repo"), error => error.code === "no_project");
    assert.equal(servers.length, 1);
});

test("reopening a panel for another project replaces its old server and data", async t => {
    const { open, servers } = await fixture(t);
    await open("panel", "/project/first");
    const view = await open("panel", "/project/second");
    assert.equal(servers[0].listening, false);
    assert.equal((await (await fetch(`${view.url}overview`)).json()).repoPath, "/project/second");
});
