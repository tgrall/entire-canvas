import { strict as assert } from "node:assert";
import { test } from "node:test";
import { renderTrailMetadata } from "../ui/trail-metadata.mjs";

class Element {
    children = [];
    dataset = {};
    attributes = {};
    events = {};
    constructor(tag) { this.tag = tag; }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.events[name] = callback; }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

function fixture(t) {
    const previous = globalThis.document;
    globalThis.document = {
        createElement: tag => new Element(tag),
        createElementNS: (_, tag) => new Element(tag),
    };
    t.after(() => { globalThis.document = previous; });
    const target = new Element("section");
    const property = name => target.all().find(item => item.dataset.property === name);
    return { target, property };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
const account = "01M04FKCCMV3DMY28E1SM3NCYT";
const profile = {
    accountId: account, login: "octocat", displayName: "Octo Cat",
    avatarUrl: "https://avatars.githubusercontent.com/u/1?v=4",
};

test("renders the screenshot metadata states with SVG icons, not badges", t => {
    const { target, property } = fixture(t);
    renderTrailMetadata(target, { status: "open", phase: "building", type: "feature" });
    assert.equal(property("status").textContent, "Building");
    assert.equal(property("type").textContent, "Feature");
    assert.equal(property("priority").textContent, "No priority");
    assert.equal(property("assignees").textContent, "Unassigned");
    assert.equal(property("status").children[0].tag, "svg");
    assert.match(property("type").children[0].innerHTML, /M12\.2929 3\.70711/);
    assert.equal(target.all().some(item => item.tag === "button"), false);

    renderTrailMetadata(target, { status: "open", phase: "complete", type: "bug", priority: "none" });
    assert.equal(property("status").textContent, "Complete");
    assert.equal(property("type").textContent, "Bug");
    renderTrailMetadata(target, { status: "closed", phase: "complete", priority: "urgent" });
    assert.equal(property("status").textContent, "Closed");
    assert.equal(property("priority").textContent, "Urgent");
});

test("resolves account references without positional matching, preserving unresolved assignees", t => {
    const { target, property } = fixture(t);
    renderTrailMetadata(target, {
        status: "open", phase: "building", type: "feature", priority: "high",
        assignees: [`ulid:${account}`, "unresolved"], assigneeProfiles: [profile],
    });
    assert.equal(property("priority").textContent, "High");
    assert.equal(property("assignees").children.at(-1).textContent, "2 assignees");
    assert.equal(property("assignees").title, "Octo Cat, unresolved");
    assert.equal(target.all().filter(item => item.tag === "img").length, 2);

    renderTrailMetadata(target, { assigneeAccountIds: [account], assigneeProfiles: [profile] });
    assert.equal(property("assignees").children.at(-1).textContent, "Octo Cat");
    assert.equal(target.all().find(item => item.tag === "img").src, profile.avatarUrl);
    renderTrailMetadata(target, { assignees: [`ulid:${account}`], assigneeProfiles: [] });
    assert.equal(property("assignees").children.at(-1).textContent, "Assigned");
    assert.equal(target.textContent.includes(account), false);
    renderTrailMetadata(target, {
        assignees: [`ulid:${account}`],
        assigneeProfiles: [{ ...profile, avatarUrl: "https://untrusted.example/avatar", login: null }],
    });
    assert.equal(target.all().some(item => item.tag === "img"), false);
});

test("loads omitted CLI profiles independently, exposing failures and allowing retry", async t => {
    const { target, property } = fixture(t);
    let attempts = 0;
    const stop = renderTrailMetadata(target, {
        number: 54, assignees: [`ulid:${account}`], project: { jurisdiction: "us" },
    }, async (route, params, options) => {
        assert.equal(route, "trail-assignees");
        assert.deepEqual(params, { id: 54, jurisdiction: "us" });
        assert.equal(options.signal.aborted, false);
        if (++attempts === 1) throw new Error("Offline");
        return [profile];
    });
    await settle();
    assert.match(target.textContent, /Could not load assignee details: Offline/);
    await target.all().find(item => item.tag === "button").events.click();
    assert.equal(property("assignees").children.at(-1).textContent, "Octo Cat");
    assert.equal(target.textContent.includes("Offline"), false);
    stop();
});

test("does not fetch unassigned trails or let late profiles update a disposed view", async t => {
    const { target } = fixture(t);
    const detail = { number: 54, project: { jurisdiction: "us" } };
    renderTrailMetadata(target, detail, () => { assert.fail("Unassigned trails need no profile request"); });
    let resolve, signal;
    const stop = renderTrailMetadata(target, { ...detail, assignees: [`ulid:${account}`] }, (_, __, options) => {
        signal = options.signal;
        return new Promise(done => { resolve = done; });
    });
    const before = target.textContent;
    stop();
    resolve([profile]);
    await settle();
    assert.equal(signal.aborted, true);
    assert.equal(target.textContent, before);
});
