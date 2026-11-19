import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renderSetup } from "./setup-ui.mjs";

globalThis.HTMLElement = class {};
globalThis.customElements = { define() {} };
const { renderBrain } = await import("./brain-ui.mjs");

class Element {
    children = [];
    events = {};
    attributes = {};
    constructor(tag) { this.tag = tag; }
    set textContent(value) { this.text = String(value ?? ""); this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.events[name] = callback; }
    querySelector() { return new Element("span"); }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

function fixture(t) {
    const previous = globalThis.document;
    globalThis.document = { createElement: tag => new Element(tag) };
    t.after(() => { globalThis.document = previous; });
    const target = new Element("main");
    const overview = { repoPath: "/session/project", status: { enabled: false, error: "not set up" }, cliAvailable: true, platform: "darwin" };
    return { target, overview };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

const card = (target, title) => target.all().find(element => element.className === "setup-action" && element.children[0].textContent === title);
const runButton = target => target.all().find(element => element.tag === "button" && element.textContent === "Run in terminal");
const stage = (target, title) => target.all().find(element => element.className === "setup-step" && element.textContent.includes(title));
const progress = (overview, values = {}) => ({ overview, checks: Object.fromEntries(
    ["install", "sessions", "agents", "connect", "publish", "trail", "brain"].map(id => [id, { complete: values[id] ?? false, detail: `${id} checked` }])) });

test("disabled projects get an ordered runnable checklist, without running setup automatically", async t => {
    const { target, overview } = fixture(t);
    const requests = [];
    t.after(renderSetup(target, { overview, get: async (...args) => {
        requests.push(args);
        return args[0] === "setup-progress" ? progress(overview, { install: true }) : { opened: true };
    } }));
    await settle();
    assert.deepEqual(requests.map(args => args[0]), ["setup-progress"]);
    assert.match(target.textContent, /\/session\/project/);
    assert.match(target.textContent, /not set up/);
    const commands = target.all().filter(element => element.tag === "pre").map(element => element.textContent).join("\n");
    for (const command of ["entire enable", "entire agent add copilot-cli", "entire session current",
        "entire brain setup --no-backfill --no-daemon", "entire repo create", "entire repo mirror add", "git push -u origin HEAD"]) {
        assert.ok(commands.includes(command), command);
    }
    assert.match(target.textContent, /spend agent tokens/);
    assert.match(target.textContent, /Upload this branch's source code/);
    await runButton(card(target, "Enable session tracking")).events.click();
    assert.deepEqual(requests.find(args => args[0] === "setup-terminal"), ["setup-terminal", { action: "enable" }, {
        method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
    }]);
    assert.equal(stage(target, "Enable session tracking").all().find(element => element.type === "checkbox").checked, false);
});

test("missing CLI and scoped setup guides keep installation and terminal failures visible", async t => {
    const { target, overview } = fixture(t);
    overview.cliAvailable = false;
    const get = async route => {
        if (route === "setup-progress") return progress(overview);
        throw new Error("Terminal unavailable.");
    };
    const stop = renderSetup(target, { overview, get });
    t.after(stop);
    await settle();
    assert.equal(target.all().find(element => element.tag === "a").href, "https://docs.entire.com/installation");
    const install = card(target, "Install Entire with Homebrew");
    const terminal = runButton(install);
    assert.equal(terminal.disabled, true);
    const consent = install.all().find(element => element.type === "checkbox");
    consent.checked = true;
    consent.events.change();
    await terminal.events.click();
    assert.match(target.textContent, /Terminal unavailable/);
    assert.equal(terminal.disabled, false);

    overview.cliAvailable = true;
    overview.status.enabled = true;
    stop();
    t.after(renderSetup(target, { overview, get, section: "publish" }));
    assert.match(target.textContent, /Publish your branch/);
    assert.equal(target.textContent.includes("entire brain setup"), false);
});

test("live progress checks update read-only boxes and preserve form inputs and consent", async t => {
    const { target, overview } = fixture(t);
    let result = progress(overview, { install: true });
    const stop = renderSetup(target, { overview, get: async () => result });
    t.after(stop);
    await settle();
    const checkbox = title => stage(target, title).all().find(element => element.type === "checkbox");
    assert.equal(checkbox("Install Entire CLI").checked, true);
    assert.equal(checkbox("Enable session tracking").checked, false);
    const connect = card(target, "Connect this checkout to Entire");
    const input = connect.all().find(element => element.type === "text");
    input.value = "/gh/acme/widget";
    input.events.input();
    const consent = connect.all().find(element => element.type === "checkbox");
    consent.checked = true;
    consent.events.change();
    result = progress({ ...overview, status: { enabled: true }, hosted: true },
        { install: true, sessions: true, agents: true, connect: true });
    await target.all().find(element => element.textContent === "Check progress").events.click();
    assert.equal(checkbox("Enable session tracking").checked, true);
    assert.equal(checkbox("Connect Copilot CLI").checked, true);
    assert.equal(checkbox("Publish your branch").checked, false);
    assert.equal(input.value, "/gh/acme/widget");
    assert.equal(consent.checked, true);
    result.checks.connect = { complete: null, detail: "Could not verify: offline" };
    await target.all().find(element => element.textContent === "Check progress").events.click();
    assert.equal(checkbox("Connect this repository to Entire").indeterminate, true);
    assert.match(target.textContent, /Could not verify: offline/);
});

test("checkboxes automatically recheck at 10 seconds, pause while hidden and stop on disposal", async t => {
    const { target, overview } = fixture(t);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let checks = 0;
    const stop = renderSetup(target, { overview, get: async () => {
        checks++;
        return progress(overview, { install: true, sessions: checks > 1 });
    } });
    t.after(stop);
    await settle();
    assert.equal(checks, 1);
    t.mock.timers.tick(9999);
    await settle();
    assert.equal(checks, 1);
    t.mock.timers.tick(1);
    await settle();
    assert.equal(checks, 2);
    assert.equal(stage(target, "Enable session tracking").all().find(element => element.type === "checkbox").checked, true);
    document.hidden = true;
    t.mock.timers.tick(10000);
    await settle();
    assert.equal(checks, 2);
    document.hidden = false;
    t.mock.timers.tick(10000);
    await settle();
    assert.equal(checks, 3);
    stop();
    t.mock.timers.tick(10000);
    await settle();
    assert.equal(checks, 3);
});

test("Brain shows setup for missing data or plugin, but preserves unrelated errors", async t => {
    const { target, overview } = fixture(t);
    overview.status.enabled = true;
    for (const state of ["absent", "missing-plugin", "offline"]) {
        const stop = renderBrain(target, {
            overview,
            get: async route => {
                if (route === "brain-viewer") return { running: false };
                if (state === "missing-plugin") throw new Error('unknown command "brain" for "entire"');
                if (state === "offline") throw new Error("Permission denied.");
                return { brain: { manifest_state: "absent" } };
            },
        });
        try {
            await settle();
            const setup = target.all().find(element => element.className === "setup-view");
            if (state === "offline") {
                assert.equal(setup, undefined);
                assert.match(target.textContent, /Permission denied/);
            } else {
                assert.ok(setup);
                assert.match(setup.textContent, /entire brain setup/);
                assert.equal(setup.textContent.includes("entire repo create"), false);
                assert.equal(target.all().find(element => element.className === "brain-tools").hidden, true);
                if (state === "missing-plugin") assert.match(setup.textContent, /unknown command/);
            }
        } finally { stop(); }
    }
});
