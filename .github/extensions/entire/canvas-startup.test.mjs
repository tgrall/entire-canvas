import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
    .replace(/^import [^\n]+;\r?\n/gm, "");

class Element {
    children = [];
    events = {};
    attributes = {};
    dataset = {};
    constructor(tag) { this.tag = tag; }
    set textContent(value) { this.text = String(value ?? ""); this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener(name, callback) { this.events[name] = callback; }
    remove() {}
}

function startCanvas({ hosted = true, firstTab } = {}) {
    const tabs = [...html.matchAll(/<button data-tab="([^"]+)" aria-selected="([^"]+)">/g)].map(([, tab, selected]) => {
        const element = new Element("button");
        element.dataset.tab = tab;
        element.setAttribute("aria-selected", selected);
        return element;
    });
    if (firstTab) tabs.unshift(tabs.splice(tabs.findIndex(tab => tab.dataset.tab === firstTab), 1)[0]);
    const elements = Object.fromEntries(["content", "repository", "status", "refresh"].map(id => [id, new Element("div")]));
    const rendered = [];
    const render = name => () => { rendered.push(name); return () => {}; };
    const document = {
        createElement: tag => new Element(tag),
        querySelector: selector => selector === "nav button[data-tab]" ? tabs[0] : elements[selector.slice(1)],
        querySelectorAll: selector => selector === "nav button" ? tabs : [],
    };
    runInNewContext(script, {
        document, window: {}, location: { href: "http://localhost/canvas/" }, URL,
        createLoader: () => new Element("loader"),
        renderTrailList: render("trails"), renderSearch: render("search"), renderSessions: render("sessions"),
        renderBrain: render("brain"),
        fetch: async url => ({
            ok: true,
            json: async () => {
                if (url.pathname.endsWith("/overview")) {
                    return { repoPath: "/repo", status: { enabled: true }, hosted, checkpoints: [] };
                }
                if (url.pathname.endsWith("/navigation")) return { revision: 0, command: null };
                throw new Error(`Unexpected request: ${url.pathname}`);
            },
        }),
        setTimeout() {},
    });
    return { tabs, elements, rendered };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const selected = tabs => tabs.filter(tab => tab.attributes["aria-selected"] === "true").map(tab => tab.dataset.tab);

test("canvas starts on the first tab, including for non-hosted repositories", async () => {
    for (const hosted of [true, false]) {
        const { tabs, elements, rendered } = startCanvas({ hosted });
        assert.deepEqual(selected(tabs), [tabs[0].dataset.tab]);
        await settle();
        assert.deepEqual(selected(tabs), [tabs[0].dataset.tab]);
        if (hosted) assert.deepEqual(rendered, ["trails"]);
        else assert.match(elements.content.textContent, /Trails are available for repositories with an entire:\/\/ origin/);
    }
});

test("startup follows tab order and refresh preserves a manually selected tab", async () => {
    const { tabs, elements, rendered } = startCanvas({ firstTab: "search" });
    await settle();
    assert.deepEqual(selected(tabs), ["search"]);
    assert.deepEqual(rendered, ["search"]);

    await tabs.find(tab => tab.dataset.tab === "brain").events.click();
    await elements.refresh.events.click();
    assert.deepEqual(selected(tabs), ["brain"]);
    assert.deepEqual(rendered, ["search", "brain", "brain"]);
});
