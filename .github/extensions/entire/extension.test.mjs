import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { shellQuote } from "./brain.mjs";
import { createNavigation, navigationActions } from "./navigation.mjs";
import { createSearchQueue } from "./search.mjs";
import { setupActions, setupCommand } from "./setup-actions.mjs";

const sourceUrl = new URL("./extension.mjs", import.meta.url);
const source = (await readFile(sourceUrl, "utf8")).replace(/^import [^\n]+;\r?\n/gm, "");

async function fixture(t, { cwd = process.cwd(), entryUrl = sourceUrl, cliAvailable = true } = {}) {
    const servers = [], terminals = [], viewers = new Map();
    let metadataDirectory = "/project/from-session";
    let registration;
    class CanvasError extends Error {
        constructor(code, message) { super(message); this.code = code; }
    }
    const session = {
        send: async () => {},
        rpc: {
            metadata: { snapshot: async () => ({ workingDirectory: metadataDirectory }) },
            canvas: { open: async input => { terminals.push(input); } },
        },
    };
    t.after(async () => {
        await Promise.all(servers.filter(server => server.listening).map(server => new Promise((resolve, reject) =>
            server.close(error => error ? reject(error) : resolve()))));
    });
    const canvas = await runInNewContext(`(async () => { ${source.replaceAll("import.meta.url", JSON.stringify(entryUrl.href))}\nreturn canvas; })()`, {
        createServer: handler => { const server = createServer(handler); servers.push(server); return server; },
        randomBytes, access, dirname, isAbsolute, join, resolve, fileURLToPath, URL, Buffer,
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
    return { canvas, open, registration, servers, terminals, viewers, setDirectory: directory => { metadataDirectory = directory; } };
}

test("canvas icon resolves relative to the installed extension", async t => {
    const { canvas } = await fixture(t);
    assert.equal(canvas.declaration.icon, "entire-tab-icon.png");
    assert.ok((await readFile(new URL(canvas.declaration.icon, sourceUrl))).length > 0);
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

test("setup actions require consent, validate arguments and execute only fixed commands in the session project", async t => {
    const { open, terminals } = await fixture(t);
    const view = await open("setup", "/project/current's worktree");
    const post = params => fetch(`${view.url}setup-terminal?${new URLSearchParams(params)}`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    for (const params of [
        { action: "push" }, { action: "constructor" }, { action: "terminal", command: "untrusted" },
        { action: "connect", repository: "/gh/acme/../other", confirmed: "true" },
        { action: "connect", repository: "/gh/acme/widget", backup: "origin", confirmed: "true" },
        { action: "trail", title: "", confirmed: "true" },
    ]) assert.equal((await post(params)).status, 400);
    assert.equal(terminals.length, 0);
    const title = "Don't lose $HOME; keep `literal` text";
    assert.equal((await post({ action: "trail", title, confirmed: "true" })).status, 200);
    assert.equal(terminals[0].input.command,
        `cd '/project/current'\\''s worktree' && export PATH='/bin':"$PATH" && '/bin/entire' trail create ${shellQuote(`--title=${title}`)}`);
});

test("the installer opens without locating a missing CLI", async t => {
    const { open, terminals } = await fixture(t, { cliAvailable: false });
    const view = await open("install", "/project");
    const response = await fetch(`${view.url}setup-terminal?action=install-script&confirmed=true`, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    });
    assert.equal(response.status, ["darwin", "linux"].includes(process.platform) ? 200 : 400);
    if (response.ok) assert.match(terminals[0].input.command, /^cd '\/project' && bash -o pipefail/);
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
