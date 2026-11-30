import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = await readFile(new URL("../ui/index.html", import.meta.url), "utf8");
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

function startCanvas({ hosted = true, enabled = true, cliAvailable = true, firstTab, getOverview } = {}) {
    const tabs = [...html.matchAll(/<button data-tab="([^"]+)" aria-selected="([^"]+)">/g)].map(([, tab, selected]) => {
        const element = new Element("button");
        element.dataset.tab = tab;
        element.setAttribute("aria-selected", selected);
        return element;
    });
    if (firstTab) tabs.unshift(tabs.splice(tabs.findIndex(tab => tab.dataset.tab === firstTab), 1)[0]);
    const elements = Object.fromEntries(["content", "repository", "refresh"].map(id => [id, new Element("div")]));
    const rendered = [], setups = [], requests = [];
    const overview = { repoPath: "/repo", status: { enabled }, cliAvailable, hosted, checkpoints: [] };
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
        renderSetup: (_, options) => { setups.push(options); rendered.push(options.section === "all" ? "setup" : options.section || "setup"); return () => {}; },
        fetch: async url => ({
            ok: true,
            json: async () => {
                if (url.pathname.endsWith("/overview")) {
                    requests.push("overview");
                    return structuredClone(getOverview ? await getOverview() : overview);
                }
                if (url.pathname.endsWith("/navigation")) return { revision: 0, command: null };
                throw new Error(`Unexpected request: ${url.pathname}`);
            },
        }),
        setTimeout() {},
    });
    return { tabs, elements, rendered, overview, setups, requests };
}

const settle = () => new Promise(resolve => setImmediate(resolve));
const selected = tabs => tabs.filter(tab => tab.attributes["aria-selected"] === "true").map(tab => tab.dataset.tab);

test("canvas starts on the first tab, including for non-hosted repositories", async () => {
    assert.doesNotMatch(html, /<div id="status"/);
    for (const hosted of [true, false]) {
        const { tabs, elements, rendered } = startCanvas({ hosted });
        assert.deepEqual(selected(tabs), [tabs[0].dataset.tab]);
        await settle();
        assert.deepEqual(selected(tabs), [tabs[0].dataset.tab]);
        if (hosted) assert.deepEqual(rendered, ["trails"]);
        else assert.deepEqual(rendered, ["publish"]);
    }
});

test("the setup path stays open after connection and can be reopened from Trails", async () => {
    const { elements, rendered, overview, setups } = startCanvas({ hosted: false });
    await settle();
    overview.hosted = true;
    await elements.refresh.events.click();
    assert.deepEqual(rendered, ["publish", "publish"]);
    await setups.at(-1).onDone();
    assert.equal(rendered.at(-1), "trails");
    await elements.content.children[0].events.click();
    assert.equal(rendered.at(-1), "publish");
});

test("choosing Trails rechecks the repository before any setup progress poll", async () => {
    const { tabs, rendered, overview, setups, requests } = startCanvas({ hosted: false });
    await settle();
    const trails = tabs.find(tab => tab.dataset.tab === "trails");
    await trails.events.click();
    assert.deepEqual(rendered, ["publish", "publish"]);
    overview.hosted = true;
    assert.equal(setups.at(-1).overview.hosted, false, "the canvas still holds the previous server response");
    await trails.events.click();
    assert.equal(requests.length, 3, "each click fetches a fresh overview");
    assert.equal(rendered.at(-1), "trails");
});

test("Browse Trails also refreshes repository state before leaving setup", async () => {
    const { overview, rendered, setups, requests } = startCanvas({ hosted: false });
    await settle();
    overview.hosted = true;
    await setups.at(-1).onDone();
    assert.equal(requests.length, 2);
    assert.deepEqual(rendered, ["publish", "trails"]);
});

test("a failed Trails status recheck is visible and does not render cached Trails", async () => {
    let failed = false;
    const { tabs, elements, rendered } = startCanvas({ getOverview: () => {
        if (failed) throw new Error("Repository status unavailable.");
        return { repoPath: "/repo", status: { enabled: true }, hosted: true, checkpoints: [] };
    } });
    await settle();
    failed = true;
    await tabs.find(tab => tab.dataset.tab === "trails").events.click();
    assert.deepEqual(rendered, ["trails"]);
    assert.match(elements.content.textContent, /Repository status unavailable/);
});

test("a pending Trails recheck cannot replace a subsequently selected tab", async () => {
    let result = { repoPath: "/repo", status: { enabled: true }, hosted: false, checkpoints: [] };
    const { tabs, rendered } = startCanvas({ getOverview: () => result });
    await settle();
    let finish;
    result = new Promise(resolve => { finish = resolve; });
    const pending = tabs.find(tab => tab.dataset.tab === "trails").events.click();
    await tabs.find(tab => tab.dataset.tab === "search").events.click();
    finish({ repoPath: "/repo", status: { enabled: true }, hosted: true, checkpoints: [] });
    await pending;
    assert.deepEqual(selected(tabs), ["search"]);
    assert.deepEqual(rendered, ["publish", "search"]);
});

test("disabled or missing Entire shows setup on any tab and refresh resumes the selected view", async () => {
    for (const cliAvailable of [true, false]) {
        const { tabs, elements, rendered, overview } = startCanvas({ enabled: false, cliAvailable });
        await settle();
        assert.deepEqual(rendered, ["setup"]);
        await tabs.find(tab => tab.dataset.tab === "search").events.click();
        assert.deepEqual(rendered, ["setup", "setup"]);
        overview.status.enabled = true;
        overview.cliAvailable = true;
        await elements.refresh.events.click();
        assert.deepEqual(rendered, ["setup", "setup", "search"]);
        assert.deepEqual(selected(tabs), ["search"]);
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

test("Docs links remain available whether or not Entire is enabled", async () => {
    const expected = [
        ["Guides", "https://docs.entire.com/guides/"],
        ["Learning", "https://docs.entire.com/learn/overview"],
        ["Blog", "https://entire.com/blog"],
        ["Discord", "https://discord.gg/jZJs3Tue4S"],
    ];
    for (const enabled of [true, false]) {
        const { tabs, elements } = startCanvas({ enabled });
        await settle();
        await tabs.find(tab => tab.dataset.tab === "docs").events.click();
        const list = elements.content.children.find(child => child.className === "docs-list");
        assert.deepEqual(list.children.map(link => [link.textContent, link.href, link.target, link.rel]),
            expected.map(([label, url]) => [label, url, "_blank", "noopener noreferrer"]));
        assert.deepEqual(selected(tabs), ["docs"]);
    }
});
