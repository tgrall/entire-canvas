import assert from "node:assert/strict";
import { test } from "node:test";
import { timelineTitle, timelineDay, timelineAvatar } from "../ui/timeline.mjs";
import { createExplorer } from "../explorer.mjs";

test("project timeline reads project events rather than the repository change feed and preserves its cursor", async () => {
    const calls = [];
    const event = { id: "event", kind: "trail_updated", fields: ["body"], occurred_at: "2026-11-08T10:27:00Z" };
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        if (command === "git") return "entire://host/gh/acme/widget";
        return JSON.stringify({ items: [event], next_cursor: "older" });
    }, "entire");
    const params = { id: "54", jurisdiction: "us", pageToken: "a+b/=" };
    assert.deepEqual(await explorer.read("trail-activity", params), { items: [event], nextPageToken: "older" });
    assert.deepEqual(calls.at(-1), ["entire", "api", "--jurisdiction", "us", "--method", "GET",
        "/api/v1/gh/acme/trails/54/timeline?per_page=20&cursor=a%2Bb%2F%3D"]);
    for (const invalid of [{ id: "../54" }, { jurisdiction: "--host" }, { pageToken: "bad\ncursor" }]) {
        await assert.rejects(explorer.read("trail-activity", { ...params, ...invalid }), /Invalid/);
    }
    assert.equal(calls.length, 2);
});

test("project timeline refuses malformed pages instead of displaying an empty success", async () => {
    for (const payload of [{}, { items: [null] }, { items: [], next_cursor: 42 }]) {
        const explorer = createExplorer("/repo", async command => command === "git"
            ? "entire://host/gh/acme/widget" : JSON.stringify(payload), "entire");
        await assert.rejects(explorer.read("trail-activity", { id: "54", jurisdiction: "us" }), /unrecognized trail timeline/);
    }
});

test("timeline labels match hosted metadata updates, membership and findings", () => {
    assert.equal(timelineTitle({ kind: "trail_updated", fields: ["body", "assignees", "priority"] }), "Updated description, assignees, priority");
    assert.equal(timelineTitle({ kind: "trail_updated", fields: [] }), "Trail updated");
    assert.equal(timelineTitle({ kind: "trail_status_changed", to_status: "in_progress" }), "Status set to in progress");
    assert.equal(timelineTitle({ kind: "change_added", repository: "widget", branch: "feature" }), "Added change widget/feature");
    assert.equal(timelineTitle({ kind: "finding_dismissed" }), "Dismissed a finding");
    assert.equal(timelineTitle({ kind: "comment", is_reply: true }), "Replied to a comment");
    assert.equal(timelineTitle({ kind: "future_event" }), "Future event");
    assert.equal(timelineTitle({ kind: "commit", title: "Fix input" }), "Fix input");
});

test("timeline days include the correct ordinal including the teen exceptions", () => {
    for (const [day, expected] of [[1, "1st"], [2, "2nd"], [3, "3rd"], [11, "11th"], [12, "12th"], [13, "13th"], [21, "21st"]]) {
        assert.ok(timelineDay(new Date(2026, 10, day, 12)).includes(` ${expected} November 2026`));
    }
});

test("avatar URLs permit only the supported HTTPS image host", () => {
    assert.equal(timelineAvatar("https://avatars.githubusercontent.com/u/1?v=4"), "https://avatars.githubusercontent.com/u/1?v=4");
    for (const value of ["javascript:alert(1)", "https://example.test/image", "http://avatars.githubusercontent.com/u/1",
        "https://user:password@avatars.githubusercontent.com/u/1", undefined]) {
        assert.equal(timelineAvatar(value), null);
    }
});
