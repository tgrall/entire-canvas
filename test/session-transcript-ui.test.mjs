import { strict as assert } from "node:assert";
import { test } from "node:test";

globalThis.HTMLElement = class {};
globalThis.customElements = { define() {} };
const { renderSessionTranscript } = await import("../ui/session-transcript-ui.mjs");

class Element {
    children = [];
    attributes = {};
    dataset = {};
    events = {};
    hidden = false;
    parentNode = null;
    className = "";
    text = "";

    constructor(tag) { this.tag = tag; }
    set textContent(value) {
        for (const child of this.children) child.parentNode = null;
        this.children = [];
        this.text = String(value ?? "");
    }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(""); }
    set innerHTML(value) { this.textContent = value.replace(/<[^>]*>/g, ""); }
    get childElementCount() { return this.children.length; }
    get nextElementSibling() {
        if (!this.parentNode) return null;
        const siblings = this.parentNode.children;
        return siblings[siblings.indexOf(this) + 1] ?? null;
    }
    append(...values) {
        for (let child of values) {
            if (typeof child === "string") {
                const text = new Element("#text");
                text.textContent = child;
                child = text;
            }
            child.remove();
            child.parentNode = this;
            this.children.push(child);
        }
    }
    replaceChildren(...children) { this.textContent = ""; this.append(...children); }
    insertBefore(child, before) {
        child.remove();
        const index = this.children.indexOf(before);
        assert.notEqual(index, -1);
        child.parentNode = this;
        this.children.splice(index, 0, child);
    }
    remove() {
        if (!this.parentNode) return;
        const siblings = this.parentNode.children;
        siblings.splice(siblings.indexOf(this), 1);
        this.parentNode = null;
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    getAttribute(name) { return this.attributes[name] ?? null; }
    removeAttribute(name) { delete this.attributes[name]; }
    addEventListener(name, callback) { this.events[name] = callback; }
    click() { if (!this.disabled) this.events.click?.(); }
    querySelector() { return new Element("span"); }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

function fixture(t) {
    const previous = globalThis.document;
    globalThis.document = {
        createElement: tag => new Element(tag),
        createElementNS: (_, tag) => new Element(tag),
    };
    t.after(() => { globalThis.document = previous; });
    const target = new Element("main");
    const elements = name => target.all().filter(element => element.className.split(" ").includes(name));
    const visible = element => {
        for (let current = element; current; current = current.parentNode) if (current.hidden) return false;
        return true;
    };
    return { target, elements, visible };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const tool = (id, name = "Bash") => ({ id, name, categories: name === "Bash" ? ["bash"] : [], input: { command: `run ${id}` } });
const message = (id, role, content, timestamp, toolCalls = []) => ({ id, role, content, timestamp, toolCalls });
const session = messages => ({
    id: "session", repository: "repo", repositoryId: "repo-id", jurisdiction: "us", status: "complete",
    session: { agent: "Agent" }, messages, checkpoints: [],
});

test("shows the session author's avatar and the agent's logo, with safe fallbacks", async t => {
    const { target, elements } = fixture(t);
    const data = session([
        message("u", "user", "Start", "2025-01-01T00:00:00Z"),
        message("a", "assistant", "Done", "2025-01-01T00:00:01Z"),
    ]);
    data.session = { agent: "Copilot CLI", authorUsername: "octocat" };
    renderSessionTranscript(target, data, { get: async () => ({ subagents: [] }) });
    await settle();
    const [user, agent] = elements("transcript-avatar");
    assert.equal(user.getAttribute("aria-label"), "octocat");
    assert.equal(user.children[0].src, "https://avatars.githubusercontent.com/octocat?s=48");
    assert.equal(agent.children[0].src, "./assets/agent-copilot.svg");
    user.children[0].events.error();
    assert.equal(user.children.length, 0);
    assert.equal(user.textContent, "O");

    target.replaceChildren();
    data.session = { agent: "External agent", authorUsername: "../unsafe" };
    renderSessionTranscript(target, data, { get: async () => ({ subagents: [] }) });
    const [unknownUser, unknownAgent] = elements("transcript-avatar");
    assert.equal(unknownUser.textContent, "U");
    assert.equal(unknownUser.children.length, 0);
    assert.equal(unknownAgent.textContent, "E");
    assert.equal(unknownAgent.children.length, 0);
});

test("groups intermediate messages and tool calls while keeping the final reply in order", async t => {
    const { target, elements, visible } = fixture(t);
    renderSessionTranscript(target, session([
        message("u", "user", "Start", "2025-01-01T00:00:00Z"),
        message("a1", "assistant", "Checking first", "2025-01-01T00:00:01Z", [tool("one"), tool("two")]),
        message("a2", "assistant", "", "2025-01-01T00:00:02Z", [tool("three")]),
        message("a3", "assistant", "Finished", "2025-01-01T00:00:03Z", [tool("four")]),
    ]), { get: async () => ({ subagents: [] }) });
    await settle();

    const group = elements("transcript-activity-toggle")[0];
    const replies = elements("transcript-markdown");
    const intermediate = replies.find(element => element.textContent.includes("Checking first"));
    const final = replies.find(element => element.textContent.includes("Finished"));
    const calls = elements("transcript-tool-toggle");
    assert.equal(group.textContent, "1 message, 4 tool calls");
    assert.equal(group.getAttribute("aria-expanded"), "false");
    assert.equal(visible(intermediate), false);
    assert.equal(visible(final), true);
    assert.ok(calls.every(call => !visible(call)));

    group.click();
    assert.equal(group.getAttribute("aria-expanded"), "true");
    assert.equal(visible(intermediate), true);
    assert.ok(calls.every(visible));
    const order = target.all();
    assert.ok(order.indexOf(intermediate) < order.indexOf(calls[0]));
    assert.ok(order.indexOf(calls[2]) < order.indexOf(final));
    assert.ok(order.indexOf(final) < order.indexOf(calls[3]));
    calls[0].click();
    assert.equal(calls[0].getAttribute("aria-expanded"), "true");
    group.click();
    assert.equal(visible(calls[0]), false);
    assert.equal(visible(final), true);
    group.click();
    assert.equal(calls[0].getAttribute("aria-expanded"), "true");
});

test("places a tools-only summary after the final response and handles tool-only turns", async t => {
    const { target, elements, visible } = fixture(t);
    renderSessionTranscript(target, session([
        message("u1", "user", "First", "2025-01-01T00:00:00Z"),
        message("a1", "assistant", "Final answer", "2025-01-01T00:00:01Z", [tool("one")]),
        message("u2", "user", "Next", "2025-01-01T00:00:02Z"),
        message("a2", "assistant", "", "2025-01-01T00:00:03Z", [tool("two")]),
    ]), { get: async () => ({ subagents: [] }) });
    await settle();

    const groups = elements("transcript-activity-toggle");
    const final = elements("transcript-markdown").find(element => element.textContent.includes("Final answer"));
    assert.deepEqual(groups.map(group => group.textContent), ["1 tool call", "1 tool call"]);
    assert.ok(target.all().indexOf(final) < target.all().indexOf(groups[0]));
    assert.equal(visible(final), true);
    groups[1].click();
    assert.equal(visible(elements("transcript-tool-toggle")[1]), true);
});

test("keeps captured subagents visible, loads them on demand, and bulk-opens only ordinary calls", async t => {
    const { target, elements, visible } = fixture(t);
    const requests = [];
    let resolveSubagents;
    const get = (route, params) => {
        requests.push({ route, params });
        if (!params.subagentId) return new Promise(resolve => { resolveSubagents = resolve; });
        return Promise.resolve({
            agent: "Claude Code", model: null, parsingWarning: null, handback: null, handbackMessages: [],
            messages: [
                message("child-u", "user", "Child prompt", "2025-01-01T00:00:00Z"),
                message("child-a", "assistant", "Child answer", "2025-01-01T00:00:01Z", [tool("child")]),
                message("child-u2", "user", "Next child prompt", "2025-01-01T00:00:02Z"),
                message("child-a2", "assistant", "Child progress", "2025-01-01T00:00:03Z"),
                message("child-a3", "assistant", "Child final", "2025-01-01T00:00:04Z"),
            ],
        });
    };
    renderSessionTranscript(target, session([
        message("u", "user", "Start", "2025-01-01T00:00:00Z"),
        message("a1", "assistant", "Delegating", "2025-01-01T00:00:01Z",
            [tool("before"), tool("launch", "Task"), tool("after")]),
        message("a2", "assistant", "Finished", "2025-01-01T00:00:02Z"),
    ]), { get });

    const group = elements("transcript-activity-toggle")[0];
    assert.equal(group.textContent, "1 message, 3 tool calls");
    group.click();
    resolveSubagents({ subagents: [{ subagentId: "child-agent", toolUseId: "launch", parentToolUseId: null, taskDescription: "Inspect" }] });
    await settle();
    assert.equal(group.getAttribute("aria-expanded"), "true");
    assert.equal(group.textContent, "1 response, 2 tool calls");
    group.click();
    const calls = elements("transcript-tool-toggle");
    const subagent = calls.find(call => call.textContent.includes("Subagent"));
    assert.equal(visible(subagent), true);
    assert.equal(visible(calls[0]), false);
    assert.equal(requests.length, 1);

    const bulk = elements("transcript-expand")[0];
    bulk.click();
    assert.equal(group.getAttribute("aria-expanded"), "true");
    assert.equal(calls[0].getAttribute("aria-expanded"), "true");
    assert.equal(subagent.getAttribute("aria-expanded"), "false");
    assert.equal(requests.length, 1);

    subagent.click();
    await settle();
    assert.equal(requests.length, 2);
    assert.equal(requests[1].params.subagentId, "child-agent");
    const childRows = elements("transcript-subagent-body")[0].all().filter(element => element.className.split(" ").includes("transcript-avatar-agent"));
    assert.ok(childRows.length >= 2);
    assert.ok(childRows.every(element => element.children[0]?.src === "./assets/agent-claude.svg"));
    const childGroup = elements("transcript-activity-toggle")[1];
    const textOnlyGroup = elements("transcript-activity-toggle")[2];
    const childCall = elements("transcript-tool-toggle").find(call => call.textContent.includes("run child"));
    assert.equal(childGroup.getAttribute("aria-expanded"), "true");
    assert.equal(childCall.getAttribute("aria-expanded"), "true");
    assert.equal(textOnlyGroup.textContent, "1 message");
    assert.equal(textOnlyGroup.getAttribute("aria-expanded"), "false");
    assert.equal(visible(elements("transcript-markdown").find(element => element.textContent.includes("Child progress"))), false);
    bulk.click();
    assert.equal(group.getAttribute("aria-expanded"), "false");
    assert.equal(childGroup.getAttribute("aria-expanded"), "false");
    assert.equal(subagent.getAttribute("aria-expanded"), "true");
});

test("bulk collapse closes a group opened before a subagent was identified", async t => {
    const { target, elements, visible } = fixture(t);
    let resolveSubagents;
    renderSessionTranscript(target, session([
        message("u", "user", "Start", "2025-01-01T00:00:00Z"),
        message("a1", "assistant", "Delegating", "2025-01-01T00:00:01Z", [tool("launch", "Task")]),
        message("a2", "assistant", "Finished", "2025-01-01T00:00:02Z"),
    ]), { get: () => new Promise(resolve => { resolveSubagents = resolve; }) });

    const group = elements("transcript-activity-toggle")[0];
    const bulk = elements("transcript-expand")[0];
    bulk.click();
    resolveSubagents({ subagents: [{ subagentId: "child", toolUseId: "launch", parentToolUseId: null }] });
    await settle();
    assert.equal(group.textContent, "1 response");
    bulk.click();
    assert.equal(group.getAttribute("aria-expanded"), "false");
    assert.equal(visible(elements("transcript-markdown").find(element => element.textContent.includes("Delegating"))), false);
    assert.equal(visible(elements("transcript-tool-toggle")[0]), true);
});
