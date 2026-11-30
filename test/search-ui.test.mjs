import { strict as assert } from "node:assert";
import { test } from "node:test";

globalThis.HTMLElement = class {};
globalThis.customElements = { define() {} };
const { renderSearch } = await import("../ui/search-ui.mjs");

class Element {
    children = [];
    attributes = {};
    events = {};
    constructor(tag) { this.tag = tag; }
    set textContent(value) { this.text = String(value ?? ""); this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    setAttribute(name, value) {
        this.attributes[name] = value;
        if (name === "class") this.className = value;
    }
    addEventListener(name, callback) { this.events[name] = callback; }
    cloneNode() {
        const clone = new Element(this.tag);
        clone.attributes = { ...this.attributes };
        return clone;
    }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
}

test("search results reuse tab icons and retain their detail actions", t => {
    const previous = globalThis.document;
    const icons = new Map(["checkpoints", "sessions", "trails"].map(tab => {
        const icon = new Element("svg");
        icon.setAttribute("data-source", tab);
        icon.setAttribute("aria-hidden", "true");
        return [tab, icon];
    }));
    globalThis.document = {
        createElement: tag => new Element(tag),
        querySelector: selector => icons.get(selector.match(/data-tab="([^"]+)"/)?.[1]) ?? null,
    };
    t.after(() => { globalThis.document = previous; });
    const target = new Element("main");
    const opened = [];
    const types = ["checkpoint", "commit", "session", "trail", "unknown"];
    const results = types.map(type => ({ type, id: `${type}-id`, repo: "repo", title: `${type} title` }));
    renderSearch(target, {
        state: { page: { results, total: results.length } },
        get: () => { throw new Error("Unexpected request"); },
        openCheckpoint: id => opened.push(["checkpoint", id]),
        openSession: id => opened.push(["session", id]),
    });

    const rows = target.all().filter(element => element.className === "row search-result");
    assert.deepEqual(rows.map(row => row.all().find(element => element.className === "search-result-icon")?.attributes["data-source"]),
        ["checkpoints", "checkpoints", "sessions", "trails", undefined]);
    for (const row of rows.slice(0, 4)) {
        assert.equal(row.all().find(element => element.className === "search-result-icon").attributes["aria-hidden"], "true");
    }
    rows.slice(0, 3).forEach(row => row.children[0].events.click());
    assert.deepEqual(opened, [["checkpoint", "checkpoint-id"], ["checkpoint", "commit-id"], ["session", "session-id"]]);
    assert.equal(rows[3].children[0].disabled, true);
    assert.equal(rows[4].children[0].disabled, true);
    assert.equal(icons.get("sessions").attributes.class, undefined);
});
