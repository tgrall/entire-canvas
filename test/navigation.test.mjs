import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createExplorer } from "../explorer.mjs";
import { createNavigation, navigationActions } from "../navigation.mjs";

const change = { repository: "widget", number: 37 };
const trail = { number: 28, title: "Fix login", phase: "in_progress", changes: [change] };

function fixture() {
    const calls = [];
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        if (command === "git") return "entire://host/gh/acme/widget";
        if (args[0] === "checkpoint") return args.includes("--json") ? '{"message":"Login checkpoint"}' : "Transcript";
        if (args[0] === "api") return JSON.stringify(args.includes("--to")
            ? { id: "01KAB123450000000000000001", jurisdiction: "us" }
            : { sessionId: "session-1", displayName: "Login session" });
        if (args[1] === "show") return JSON.stringify(trail);
        if (args[1] === "finding") return JSON.stringify(args.includes("--cursor=second")
            ? { findings: [{ id: "one" }, { id: "two" }], has_more: false }
            : { findings: [{ id: "one" }], has_more: true, next_cursor: "second" });
        throw new Error("Unexpected command.");
    }, "entire");
    return { navigation: createNavigation(explorer), explorer, calls };
}

test("trail actions count all finding pages without duplicates and target the selected change", async () => {
    const { navigation, calls } = fixture();
    assert.deepEqual(await navigation.invoke("open_trail", { number: 28, change }), {
        title: "Fix login", status: "in_progress", openFindingCount: 2,
    });
    assert.deepEqual(navigation.snapshot(), { revision: 1, command: { action: "open_trail", number: 28, change } });
    assert.equal(calls.some(args => args.includes("--cursor=second")), true);
    const findingCalls = calls.filter(args => args.includes("finding"));
    assert.equal(findingCalls.every(args => args.includes("current") && args.includes("open")), true);
    await assert.rejects(navigation.invoke("open_trail", { number: 28, change: { ...change, number: 38 } }), /not attached/);
    assert.equal(navigation.snapshot().revision, 1);
});

test("findings resolve a change to its trail and preserve the requested filter", async () => {
    const { navigation, calls } = fixture();
    assert.deepEqual(await navigation.invoke("show_findings", { repository: "widget", change: 37, status: "stale" }), {
        title: "widget #37 findings", status: "stale", openFindingCount: 2,
    });
    assert.deepEqual(calls.find(args => args.includes("show")),
        ["entire", "trail", "show", "widget/37", "--project", "gh/acme", "--json"]);
    assert.deepEqual(navigation.snapshot().command, { action: "show_findings", number: 28, change, status: "stale" });
});

test("session IDs alone resolve the configured repository; checkpoints retain their ID", async () => {
    const { navigation, calls } = fixture();
    assert.deepEqual(await navigation.invoke("open_session", { sessionId: "session-1" }), {
        title: "Login session", status: null, openFindingCount: null,
    });
    assert.deepEqual(navigation.snapshot().command, { action: "open_session", sessionId: "session-1" });
    assert.equal(calls.some(args => args.includes("/api/v1/repos/01KAB123450000000000000001/sessions/session-1")), true);
    assert.deepEqual(await navigation.invoke("open_checkpoint", { id: "ABCDEF123456" }), {
        title: "Login checkpoint", status: null, openFindingCount: null,
    });
    assert.deepEqual(navigation.snapshot(), { revision: 2, command: { action: "open_checkpoint", id: "ABCDEF123456" } });
});

test("invalid inputs never execute commands or change navigation", async () => {
    const { navigation, calls } = fixture();
    for (const [action, input] of [
        ["open_checkpoint", { id: "--help" }],
        ["open_session", { sessionId: "../other" }],
        ["open_trail", { number: Number.MAX_SAFE_INTEGER + 1 }],
        ["open_trail", { number: "28" }],
        ["open_trail", { number: 28, change: { repository: "../other", number: 37 } }],
        ["open_trail", { number: 28, change: { ...change, extra: true } }],
        ["show_findings", { repository: "widget", change: 37, status: "any" }],
        ["show_findings", { repository: "--repo", change: 37, status: "open" }],
        ["open_session", { sessionId: "session-1", repository: "widget" }],
    ]) await assert.rejects(navigation.invoke(action, input), /Invalid/);
    assert.deepEqual(calls, []);
    assert.deepEqual(navigation.snapshot(), { revision: 0, command: null });
    const checkpointSchema = navigationActions.find(action => action.name === "open_checkpoint").inputSchema.properties.id;
    assert.equal(new RegExp(checkpointSchema.pattern).test("abcdef123456"), true);
    assert.equal(new RegExp(checkpointSchema.pattern).test("01kab123450000000000000001"), true);
});

test("lookup failures and pagination loops surface errors without publishing navigation", async () => {
    const failure = createNavigation({ read: async () => { throw new Error("Entire unavailable."); } });
    await assert.rejects(failure.invoke("open_session", { sessionId: "session-1" }), /Entire unavailable/);
    assert.equal(failure.snapshot().command, null);
    const loop = createNavigation({ read: async route => route === "trail" ? { detail: trail }
        : { items: [], nextPageToken: "repeat" } });
    await assert.rejects(loop.invoke("open_trail", { number: 28 }), /repeated a findings pagination token/);
    assert.equal(loop.snapshot().command, null);
});

test("whole-trail counts include each change and navigation is isolated between panels", async () => {
    const navigation = createNavigation({ read: async route => route === "trail"
        ? { detail: { ...trail, changes: [change, { repository: "other", number: 9 }] } }
        : { items: [{ id: "one" }] } });
    const other = fixture().navigation;
    const summary = await navigation.invoke("open_trail", { number: 28 });
    assert.equal(summary.openFindingCount, 2);
    assert.deepEqual(other.snapshot(), { revision: 0, command: null });
});
