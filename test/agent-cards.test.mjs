import { strict as assert } from "node:assert";
import { test } from "node:test";
import { agentCard, cardStatus, chartPoints, columnCount, loadAgentCards, renderAgentCards, valueDisplay } from "../ui/agent-cards.mjs";

class Element {
    children = [];
    dataset = {};
    attributes = {};
    events = {};
    style = {};
    constructor(tag) { this.tag = tag; }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return (this.text || "") + this.children.map(child => child.textContent).join(""); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.text = ""; this.children = children; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(name, callback) { this.events[name] = callback; }
    all() { return [this, ...this.children.flatMap(child => child.all())]; }
    find(cls) { return this.all().filter(item => (item.className || item.attributes.class || "").split(" ").includes(cls)); }
}

function fixture(t) {
    const previous = globalThis.document;
    globalThis.document = { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
    t.after(() => { globalThis.document = previous; });
    return new Element("section");
}

// Histories are newest first, so each reading made is older than the one before it.
let sequence = 0;
const reading = (fields = {}) => ({ percent_value: null, size_value: null, boolean_value: null, rationale: null,
    run_id: `run-${++sequence}`, head_sha: "abc", updated_at: `2026-11-19T07:${String(60 - sequence).padStart(2, "0")}:00.000Z`, ...fields });
const agent = ({ name = "Code review", value_type = "boolean", polarity = "lower_is_better", history = [], latest, ...rest } = {}) => {
    const current = rest.reading === undefined ? history[0] ?? null : rest.reading;
    return { agent: { id: `id-${name}`, name, preset: null }, signal: { value_type, polarity }, reading: current,
        trend_delta: null, waiting_for: rest.waiting_for ?? null, history: history.map(item => ({ kind: "reading", ...item })),
        latest_run: latest === undefined ? current && { id: current.run_id, status: "succeeded", head_sha: "abc", created_at: current.updated_at, error: null } : latest };
};
const columns = card => chartPoints(card).map(point => point.empty ? "empty" : point.item.kind === "canceled" ? "canceled"
    : point.item.kind === "failed" ? "failed" : point.quality).join(" ");

test("grades readings as Entire.com does: verdicts, chevron sizes and percent bands", () => {
    const pass = agentCard(agent({ history: [reading({ boolean_value: false })] }));
    assert.deepEqual(valueDisplay(pass), { value: "Pass", tone: "success" });
    const fail = agentCard(agent({ history: [reading({ boolean_value: true })] }));
    assert.deepEqual(valueDisplay(fail), { value: "Fail", tone: "warning" });
    const slop = agentCard(agent({ name: "Slop", value_type: "size", history: [reading({ size_value: "medium" }), reading({ size_value: "small" })] }));
    assert.deepEqual(valueDisplay(slop), { value: "Med", tone: "warning" });
    assert.equal(columns(slop), "empty empty empty empty success warning");
    const percent = agentCard(agent({ value_type: "percent", polarity: "higher_is_better", history: [reading({ percent_value: 33 })] }));
    assert.deepEqual(valueDisplay(percent), { value: "33%", tone: "warning" });
    assert.equal(chartPoints(percent).at(-1).quality, "danger");
});

test("pins an in-flight re-review, a failed attempt and a canceled run to the rightmost column", () => {
    const previous = reading({ boolean_value: false });
    const reviewing = agentCard(agent({ history: [previous], latest: { id: "run-next", status: "running", head_sha: "def", created_at: "2026-11-20T00:00:00.000Z", error: null } }));
    assert.deepEqual(valueDisplay(reviewing), { value: "Running", tone: "muted" });
    assert.equal(cardStatus(reviewing).state, "Running");
    assert.deepEqual(chartPoints(reviewing).slice(-2).map(point => [point.quality, point.latest]), [["success", false], ["neutral", true]]);

    const failed = agentCard(agent({ history: [previous], latest: { id: "run-failed", status: "failed", head_sha: "def", created_at: "2026-11-20T00:00:00.000Z", error: { code: "x", message: "boom" } } }));
    assert.deepEqual(cardStatus(failed), { label: "Failed", danger: true, state: "Failed",
        description: "Latest attempt failed. Showing the previous reading." });
    assert.equal(columns(failed), "empty empty empty empty success failed");

    const canceledRun = { kind: "canceled", ...reading(), run_id: "run-canceled" };
    const canceled = agentCard(agent({ history: [canceledRun, previous], reading: previous,
        latest: { id: "run-canceled", status: "canceled", head_sha: "def", created_at: canceledRun.updated_at, error: null } }));
    assert.deepEqual(valueDisplay(canceled), { value: "Canceled", tone: "muted" });
    assert.equal(columns(canceled), "empty empty empty empty success canceled");
});

test("a waiting agent shows its note over six empty columns", () => {
    const waiting = agentCard(agent({ reading: null, latest: null, waiting_for: "ready" }));
    assert.equal(valueDisplay(waiting), null);
    assert.deepEqual(cardStatus(waiting), { label: "Waiting", danger: false, state: "Waiting",
        description: "Runs when this change is marked ready for review." });
    assert.equal(columns(waiting), Array(6).fill("empty").join(" "));
});

test("balances the card grid at four per row", () => {
    assert.deepEqual([1, 2, 3, 4, 5, 6, 8, 9].map(columnCount), [1, 2, 3, 4, 3, 3, 4, 3]);
});

test("renders sorted agent cards, then active runner monitors, with hover previews", t => {
    const target = fixture(t);
    const history = [reading({ boolean_value: true, rationale: "Found a bug." }), reading({ boolean_value: false })];
    renderAgentCards(target, {
        agents: [agent({ name: "Security review", history: [reading({ boolean_value: false })] }), agent({ history })],
        monitors: [
            { key: "slop", label: "Slop", value_type: "size", polarity: "lower_is_better", state: "evaluated", run_id: "m1", updated_at: "2026-11-19T00:00:00.000Z", size_value: "large" },
            { key: "drift", label: "Drift", value_type: "percent", polarity: "lower_is_better", state: "disabled", run_id: "m2", updated_at: "" },
        ],
    });
    const [agents, monitors] = target.children;
    assert.equal(target.hidden, false);
    assert.equal(agents.dataset.columns, "2");
    const cards = agents.find("trail-monitor-card");
    assert.deepEqual(cards.map(card => card.attributes["aria-label"]), ["Code review agent", "Security review agent"]);
    const value = cards[0].find("trail-monitor-value")[0];
    assert.equal(value.textContent, "Fail");
    assert.equal(cards[0].title, "Found a bug.");
    const chart = cards[0].find("trail-monitor-column");
    assert.deepEqual(chart.map(column => column.dataset.state), ["empty", "empty", "empty", "empty", "success", "warning"]);
    assert.equal(chart[5].dataset.latest, "true");
    assert.equal(chart[5].find("trail-monitor-marker").length, 1);
    assert.equal(chart[5].find("trail-monitor-icon")[0].innerHTML.includes("M4 12L12 4"), true);
    chart[4].events.pointerenter();
    assert.deepEqual([value.textContent, value.dataset.tone], ["Pass", "success"]);
    cards[0].events.pointerleave();
    assert.equal(value.textContent, "Fail");
    assert.deepEqual(monitors.find("trail-monitor-card").map(card => card.find("trail-monitor-value")[0].textContent), ["High"]);
    assert.equal(monitors.find("trail-monitor-card")[0].attributes["aria-label"], "Slop monitor");

    renderAgentCards(target, { agents: [], monitors: [] });
    assert.equal(target.hidden, true);
});

test("follows an open change faster while a run is in flight and stops when the change is closed", async t => {
    const target = fixture(t);
    const latest = status => ({ id: "run-1", status, head_sha: "abc", created_at: "2026-11-19T00:00:00.000Z", error: null });
    const replies = [
        { status: "open", agents: [agent({ reading: null, latest: latest("running") })], monitors: [] },
        { status: "closed", agents: [agent({ history: [reading({ boolean_value: false, run_id: "run-1" })] })], monitors: [] },
    ];
    const calls = [];
    const stop = loadAgentCards(target, { number: 37, repositoryId: "01KAB123450000000000000001" }, "us", async (route, params) => {
        calls.push([route, params]);
        return replies.shift();
    }, { activeDelay: 5, idleDelay: 60_000 });
    t.after(stop);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.deepEqual(calls, Array(2).fill(["change-agents", { id: 37, repositoryId: "01KAB123450000000000000001", jurisdiction: "us" }]));
    assert.equal(target.find("trail-monitor-value")[0].textContent, "Pass");
});

test("offers a retry when the agents can't be read", async t => {
    const target = fixture(t);
    let attempts = 0;
    const stop = loadAgentCards(target, { number: 37, repositoryId: "01KAB123450000000000000001" }, "us", async () => {
        if (++attempts === 1) throw new Error("offline");
        return { status: "merged", agents: [agent({ history: [reading({ boolean_value: false })] })], monitors: [] };
    });
    t.after(stop);
    await new Promise(resolve => setImmediate(resolve));
    assert.match(target.textContent, /Could not load agents: offline/);
    target.all().find(item => item.tag === "button").events.click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(target.find("trail-monitor-card").length, 1);
    const unlinked = new Element("section");
    loadAgentCards(unlinked, { number: 37 }, "us", () => assert.fail("no repository to read"))();
    assert.equal(unlinked.hidden, true);
});
