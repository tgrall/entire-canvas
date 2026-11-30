import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renderSetup } from "../ui/setup-ui.mjs";

globalThis.HTMLElement = class {};
globalThis.customElements = { define() {} };
const { renderBrain } = await import("../ui/brain-ui.mjs");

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
const stage = (target, title) => target.all().find(element => element.className === "setup-step"
    && element.children[0].children[0].all().some(child => child.tag === "strong"
        && (child.textContent === title || child.textContent === `${title} (optional)`)));
const progress = (overview, values = {}) => ({ overview, checks: Object.fromEntries(
    ["install", "sessions", "agents", "connect", "publish", "trail", "brain-install", "brain-setup", "brain-connect"].map(id => [id, { complete: values[id] ?? false, detail: `${id} checked` }])) });
const cloudStatus = (loggedIn, found) => ({ login: { complete: loggedIn, detail: "Sign-in checked." },
    hosting: { complete: found, detail: "Repository checked." } });

test("disabled projects get an ordered runnable checklist, without running setup automatically", async t => {
    const { target, overview } = fixture(t);
    const requests = [];
    t.after(renderSetup(target, { overview, get: async (...args) => {
        requests.push(args);
        return args[0] === "setup-progress" ? progress(overview, { install: true }) : { opened: true };
    } }));
    await settle();
    assert.deepEqual(requests.map(args => args[0]), ["setup-progress", "setup-cloud"]);
    assert.match(target.textContent, /\/session\/project/);
    assert.match(target.textContent, /not set up/);
    const commands = target.all().filter(element => element.tag === "pre").map(element => element.textContent).join("\n");
    for (const command of ["entire enable", "entire agent add copilot-cli", "entire session current",
        "entire plugin install brain", "entire plugin list", "entire brain setup --no-backfill --no-daemon",
        "entire brain connect", "entire repo create", "entire repo mirror add", "git push -u origin HEAD"]) {
        assert.ok(commands.includes(command), command);
    }
    assert.match(target.textContent, /spend agent tokens/);
    assert.match(target.textContent, /Uploads this branch's source code/);
    for (const title of ["Connect this checkout to Entire", "Publish this branch"]) {
        const options = card(target, title).all().filter(element => element.tag === "label"
            && element.children.some(child => child.type === "checkbox"));
        assert.deepEqual(options.map(element => element.textContent), ["Open in a new terminal"], title);
    }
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
    assert.equal(terminal.disabled, false);
    await terminal.events.click();
    assert.match(target.textContent, /Terminal unavailable/);
    assert.equal(terminal.disabled, false);

    overview.cliAvailable = true;
    overview.status.enabled = true;
    stop();
    t.after(renderSetup(target, { overview, get, section: "publish" }));
    assert.match(target.textContent, /Publish your branch/);
    assert.equal(target.textContent.includes("entire brain setup"), true);
});

test("publishing explains missing prerequisites and becomes runnable when connected", async t => {
    const { target, overview } = fixture(t);
    let result = progress({ ...overview, cliAvailable: false });
    const requests = [];
    t.after(renderSetup(target, { overview: result.overview, get: async (route, params) => {
        requests.push({ route, params });
        return route === "setup-cloud" ? cloudStatus(true, true) : route === "setup-terminal" ? { opened: true } : result;
    } }));
    await settle();
    const publish = card(target, "Publish this branch");
    const run = runButton(publish);
    const refresh = target.all().find(element => element.tag === "button" && element.textContent === "Check progress");
    assert.equal(run.disabled, true);
    assert.match(publish.textContent, /Install the Entire CLI before publishing/);

    result = progress(overview);
    await refresh.events.click();
    assert.equal(run.disabled, true);
    assert.match(publish.textContent, /Enable session tracking in Step 2 before publishing/);

    result = progress({ ...overview, status: { enabled: true } });
    await refresh.events.click();
    assert.equal(run.disabled, true);
    assert.match(publish.textContent, /Connect this checkout's origin to Entire in Step 4.3/);

    result = progress({ ...overview, status: { enabled: true }, hosted: true });
    await refresh.events.click();
    assert.equal(run.disabled, false);
    assert.doesNotMatch(publish.textContent, /before publishing/);
    await run.events.click();
    assert.deepEqual(requests.find(request => request.route === "setup-terminal").params, { action: "push" });
});

test("live progress checks update read-only boxes, preserve form inputs and run entered values without consent", async t => {
    const { target, overview } = fixture(t);
    let result = progress(overview, { install: true });
    const requests = [];
    const stop = renderSetup(target, { overview, get: async (route, params) => {
        requests.push({ route, params });
        return route === "setup-cloud" ? cloudStatus(true, true) : route === "setup-terminal" ? { opened: true } : result;
    } });
    t.after(stop);
    await settle();
    const checkbox = title => stage(target, title).all().find(element => element.type === "checkbox");
    assert.equal(checkbox("Install Entire CLI").checked, true);
    assert.equal(checkbox("Enable session tracking").checked, false);
    const connect = card(target, "Connect this checkout to Entire");
    const input = connect.all().find(element => element.type === "text");
    const run = runButton(connect);
    assert.equal(run.disabled, true);
    input.value = "/gh/acme/widget";
    input.events.input();
    result = progress({ ...overview, status: { enabled: true }, hosted: true },
        { install: true, sessions: true, agents: true, connect: true });
    await target.all().find(element => element.textContent === "Check progress").events.click();
    assert.equal(checkbox("Enable session tracking").checked, true);
    assert.equal(checkbox("Connect Copilot CLI").checked, true);
    assert.equal(checkbox("Publish your branch").checked, false);
    assert.equal(input.value, "/gh/acme/widget");
    assert.equal(run.disabled, false);
    await run.events.click();
    assert.deepEqual(requests.find(request => request.route === "setup-terminal").params,
        { action: "connect", repository: "/gh/acme/widget", backup: "" });
    result.checks.connect = { complete: null, detail: "Could not verify: offline" };
    await target.all().find(element => element.textContent === "Check progress").events.click();
    assert.equal(checkbox("Connect this local checkout to Entire").indeterminate, true);
    assert.match(target.textContent, /Could not verify: offline/);
});

test("all actions reuse the terminal by default and new-terminal creation is explicit and one-shot", async t => {
    const { target, overview } = fixture(t);
    const requests = [];
    const stop = renderSetup(target, { overview, get: async (route, params) => {
        requests.push({ route, params });
        if (route === "setup-progress") return { ...progress(overview, { install: true }), terminalOpen: true };
        return { opened: true };
    } });
    t.after(stop);
    await settle();
    const version = runButton(card(target, "Check Entire installation"));
    await version.events.click();
    assert.equal(version.disabled, false);
    const label = card(target, "Check Entire installation").all().find(element => element.tag === "label"
        && element.textContent === "Open in a new terminal");
    const confirmation = label.all().find(element => element.type === "checkbox");
    assert.equal(confirmation.checked, false);
    confirmation.checked = true;
    assert.equal(version.disabled, false);
    await version.events.click();
    assert.deepEqual(requests.filter(request => request.route === "setup-terminal").map(request => request.params),
        [{ action: "version" }, { action: "version", newTerminal: "true" }]);
    assert.equal(confirmation.checked, false);
    assert.equal(version.disabled, false);
    await version.events.click();
    assert.deepEqual(requests.filter(request => request.route === "setup-terminal").at(-1).params, { action: "version" });
    assert.equal(target.textContent.includes("previous command has finished"), false);
});

test("the setup guide offers step-by-step or a copyable Entire enablement prompt before the checklist", async t => {
    const { target, overview } = fixture(t);
    const stop = renderSetup(target, { overview, get: async () => progress(overview) });
    t.after(stop);
    await settle();
    const view = target.children[0];
    const choiceIndex = view.children.findIndex(element => element.className === "setup-prompt-choice");
    const stepsIndex = view.children.findIndex(element => element.tag === "ol" && element.className === "setup-steps");
    assert.ok(choiceIndex >= 0 && choiceIndex < stepsIndex);
    const choice = view.children[choiceIndex];
    assert.match(choice.textContent, /Option 1: Follow the step-by-step instructions in this guide\./);
    assert.match(choice.textContent, /Option 2: Copy the Entire enablement prompt and give it to your agent\./);
    const copied = [];
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async text => copied.push(text) } } });
    t.after(() => previousNavigator ? Object.defineProperty(globalThis, "navigator", previousNavigator) : delete globalThis.navigator);
    const button = choice.all().find(element => element.className === "setup-copy");
    assert.equal(button.textContent, "Copy Entire enablement prompt");
    await button.events.click();
    assert.equal(button.textContent, "Copied");
    assert.match(copied[0], /Check whether the Entire CLI is installed/);
    assert.match(copied[0], /connect Copilot CLI/);
    assert.match(copied[0], /Sign in with entire login/);
    assert.match(copied[0], /Ask me which Entire project and repository to use/);
    assert.match(copied[0], /preserve any existing origin/);
    assert.match(copied[0], /Set up Brain in three sub-steps/);
    assert.match(copied[0], /entire plugin install brain/);
    assert.match(copied[0], /entire brain connect/);
});

test("cloud onboarding is numbered, defaults to a native repository and uses an agent prompt for the first Trail", async t => {
    const { target, overview } = fixture(t);
    const stop = renderSetup(target, { overview, get: async () => progress(overview) });
    t.after(stop);
    await settle();
    const cloud = stage(target, "Use the Entire cloud platform");
    assert.equal(cloud.all().find(element => element.className === "setup-number").textContent, "4");
    const substeps = cloud.all().find(element => element.className === "setup-steps setup-substeps");
    assert.deepEqual(substeps.children.map(item => item.all().find(element => element.className === "setup-number").textContent),
        ["4.1", "4.2", "4.3", "4.4"]);
    assert.match(stage(cloud, "Sign in or create an account").textContent, /entire login/);
    assert.match(cloud.textContent, /project contains one or many repositories/);
    assert.match(cloud.textContent, /entire project create/);
    const choice = cloud.all().find(element => element.tag === "select");
    assert.equal(choice.value, "create");
    const mirror = card(cloud, "Mirror a GitHub repository");
    const mirrorContainer = cloud.all().find(element => element.children.includes(mirror));
    const nativeContainer = cloud.all().find(element => element.children.includes(card(cloud, "Create an Entire repository")));
    assert.equal(mirrorContainer.hidden, true);
    choice.value = "mirror";
    choice.events.change();
    assert.equal(mirrorContainer.hidden, false);
    assert.equal(nativeContainer.hidden, true);
    for (const [title, number] of [["Connect this local checkout to Entire", "4.3"], ["Publish your branch", "4.4"],
        ["Create your first Trail with your agent", "5"], ["Add repository memory with Brain", "6"]]) {
        assert.equal(stage(target, title).all().find(element => element.className === "setup-number").textContent, number);
    }
    const brain = stage(target, "Add repository memory with Brain");
    assert.deepEqual(brain.all().find(element => element.className === "setup-steps setup-substeps").children
        .map(item => item.all().find(element => element.className === "setup-number").textContent), ["6.1", "6.2", "6.3"]);
    assert.ok(stage(brain, "Connect Brain to Entire"));
    const trail = stage(target, "Create your first Trail with your agent");
    assert.match(trail.textContent, /Create a new Entire Trail "Update the readme saying that this project has Joined the Rebellion"/);
    assert.match(trail.textContent, /Attach this branch to the Trail you have created\nOpen the trail/);
    assert.equal(trail.all().some(element => element.textContent === "Run in terminal"), false);
    const copied = [];
    const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async text => copied.push(text) } } });
    t.after(() => previousNavigator ? Object.defineProperty(globalThis, "navigator", previousNavigator) : delete globalThis.navigator);
    const copy = trail.all().find(element => element.className === "setup-copy");
    await copy.events.click();
    assert.equal(copied[0], 'Create a new Entire Trail "Update the readme saying that this project has Joined the Rebellion"\nCreate a new branch, and update the readme, and push the code\nAttach this branch to the Trail you have created\nOpen the trail');
    assert.equal(copy.textContent, "Copied");
    await card(target, "Check Entire installation").all().find(element => element.className === "setup-copy").events.click();
    assert.equal(copied[1], "entire version");
});

test("sign-in is independent of origin; rechecking a ready repository collapses cloud setup without claiming a push", async t => {
    const { target, overview } = fixture(t);
    let result = progress(overview, { install: true });
    let remote = cloudStatus(true, false);
    t.after(renderSetup(target, { overview, get: async route => route === "setup-cloud" ? remote : result }));
    await settle();
    const sessions = stage(target, "Enable session tracking");
    assert.equal(sessions.children[0].open, true);
    const cloud = stage(target, "Use the Entire cloud platform");
    const login = stage(cloud, "Sign in or create an account");
    assert.equal(login.attributes["data-state"], "complete");
    assert.equal(login.children[0].open, false);
    const substeps = cloud.all().find(element => element.className === "setup-steps setup-substeps");
    cloud.children[0].open = true;
    for (const item of substeps.children) item.children[0].open = true;
    result = progress({ ...overview, hosted: true, status: { enabled: true } },
        { install: true, sessions: true, agents: true, connect: true });
    const refresh = target.all().find(element => element.tag === "button" && element.textContent === "Check progress");
    await refresh.events.click();
    await settle();
    assert.equal(stage(cloud, "Connect this local checkout to Entire").attributes["data-state"], "complete", "an Entire origin completes the connect step");
    assert.equal(cloud.attributes["data-state"], "missing", "the parent waits for the repository to be visible");
    remote = cloudStatus(true, true);
    const recheck = cloud.all().find(element => element.textContent === "Recheck cloud status");
    await recheck.events.click();
    assert.equal(sessions.children[0].open, false);
    assert.equal(cloud.children[0].open, false);
    assert.ok(substeps.children.every(item => item.children[0].open === false));
    assert.equal(stage(target, "Publish your branch").all().find(element => element.type === "checkbox").checked, false);
    assert.equal(stage(target, "Create your first Trail with your agent").attributes["data-next"], "true");
    cloud.children[0].open = true;
    await refresh.events.click();
    assert.equal(cloud.children[0].open, true, "users can reopen completed sections without polling closing them");
    remote = cloudStatus(false, true);
    await recheck.events.click();
    assert.equal(login.attributes["data-next"], "true", "a hosted repo is not evidence of an active login");
});

test("Step 5 offers Browse Trails as soon as the checkout is connected to Entire", async t => {
    const { target, overview } = fixture(t);
    let result = progress({ ...overview, status: { enabled: true } }, { install: true, sessions: true });
    let opened = 0;
    t.after(renderSetup(target, { overview, onDone: () => opened++,
        get: async route => route === "setup-cloud" ? cloudStatus(true, false) : result }));
    await settle();
    const trail = stage(target, "Create your first Trail with your agent");
    const browse = trail.all().find(element => element.tag === "button" && element.textContent === "Browse Trails");
    assert.equal(browse.hidden, true);
    result = progress({ ...overview, hosted: true, status: { enabled: true } }, { install: true, sessions: true, connect: true });
    await target.all().find(element => element.textContent === "Check progress").events.click();
    assert.equal(browse.hidden, false);
    await browse.events.click();
    assert.equal(opened, 1);
});

test("checkboxes automatically recheck at 10 seconds, pause while hidden and stop on disposal", async t => {
    const { target, overview } = fixture(t);
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let checks = 0, cloudChecks = 0;
    const stop = renderSetup(target, { overview, get: async route => {
        if (route === "setup-cloud") { cloudChecks++; return cloudStatus(false, false); }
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
    assert.equal(cloudChecks, 1);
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
                assert.deepEqual(setup.all().find(element => element.className === "setup-steps setup-substeps").children
                    .map(item => item.all().find(element => element.className === "setup-number").textContent), ["1.1", "1.2", "1.3"]);
                for (const command of ["entire plugin install brain", "entire brain connect"]) assert.match(setup.textContent, new RegExp(command));
                assert.equal(setup.textContent.includes("entire repo create"), false);
                assert.equal(target.all().find(element => element.className === "brain-tools").hidden, true);
                if (state === "missing-plugin") assert.match(setup.textContent, /unknown command/);
            }
        } finally { stop(); }
    }
});

test("ready Brain offers only a collapsed connect command when disconnected", async t => {
    const { target, overview } = fixture(t);
    Object.assign(overview, { status: { enabled: true }, hosted: true });
    for (const hosted of ["disconnected", "connected", "unknown", "no-egress"]) {
        const requests = [];
        let terminalError = true;
        const stop = renderBrain(target, { overview, get: async (route, params) => {
            requests.push({ route, params });
            if (route === "brain-viewer") return { running: false };
            if (route === "setup-terminal") {
                if (terminalError) throw new Error("Terminal unavailable.");
                return { opened: true };
            }
            return { brain: { manifest_state: "current" }, hosted: {
                state: hosted === "no-egress" ? "disconnected" : hosted, no_egress: hosted === "no-egress",
            } };
        } });
        try {
            await settle();
            const panel = target.all().find(element => element.className === "brain-setup");
            assert.ok(target.all().find(element => element.className === "brain-summary"));
            assert.equal(target.all().find(element => element.className === "brain-tools").hidden, false);
            assert.equal(requests.some(request => request.route === "setup-progress"), false);
            assert.equal(target.all().some(element => element.className === "setup-view"), false);
            if (hosted === "connected" || hosted === "unknown") {
                assert.equal(panel, undefined);
                continue;
            }
            assert.equal(panel.open, false);
            assert.equal(panel.all().find(element => element.tag === "pre").textContent, "entire brain connect");
            assert.equal(requests.some(request => request.route === "setup-terminal"), false);
            const connect = runButton(panel);
            if (hosted === "no-egress") {
                assert.equal(connect.disabled, true);
                assert.match(panel.textContent, /Network egress is disabled/);
                continue;
            }
            assert.equal(connect.disabled, false);
            await connect.events.click();
            assert.match(panel.textContent, /Terminal unavailable/);
            assert.equal(connect.disabled, false);
            terminalError = false;
            await connect.events.click();
            assert.match(panel.textContent, /Finish connecting there/);
            assert.equal(requests.find(request => request.route === "setup-terminal").params.action, "brain-connect");
        } finally { stop(); }
    }
});
