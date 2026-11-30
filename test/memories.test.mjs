import assert from "node:assert/strict";
import { test } from "node:test";
import { readChangeMemories } from "../memories.mjs";

test("memories use all commit pages and checkpoint/session anchors, then collect all fact pages", async () => {
    const requests = [];
    const result = await readChangeMemories(async (path, body) => {
        requests.push({ path, body });
        if (path.endsWith("/changes/37")) return { number: 37, id: "change", status: "open", branch: "feature/a", base: "main" };
        if (path.includes("/git/")) {
            const params = new URL(path, "https://example.test").searchParams;
            assert.equal(params.get("ref"), "feature/a");
            assert.equal(params.get("notRef"), "main");
            return params.has("pageToken")
                ? { commits: [{ sha: "b", message: "Entire-Checkpoint: cp-b" }] }
                : { commits: [{ sha: "a", trailers: [{ key: "Entire-Checkpoint", value: "cp-a" }] }], nextPageToken: "commits-next" };
        }
        if (path.endsWith("commits:resolve-rows")) {
            assert.deepEqual(body.commitShas, ["a", "b"]);
            return { rows: { a: { checkpoints: [{ checkpointId: "cp-c", sessions: [{ sessionId: "session" }] }] }, b: {} } };
        }
        assert.deepEqual(body.commits, ["a", "b"]);
        assert.deepEqual(body.checkpointIds, ["cp-a", "cp-b", "cp-c"]);
        assert.deepEqual(body.sessionIds, ["session"]);
        assert.deepEqual(body.trailIds, []);
        return body.pageToken
            ? { items: [{ factId: "two", text: "Old memory", status: "superseded" }] }
            : { items: [{ factId: "one", text: "Current memory", status: "active", privateMetadata: "omit" }], nextPageToken: "facts-next" };
    }, "repo", "37");
    assert.deepEqual(result.items, [
        { factId: "one", text: "Current memory", status: "active" },
        { factId: "two", text: "Old memory", status: "superseded" },
    ]);
    assert.equal(requests.length, 6);
});

test("merged memories use saved SHAs and merged membership, not a recycled branch", async () => {
    const result = await readChangeMemories(async (path, body) => {
        if (path.endsWith("/changes/19")) return {
            number: 19, id: "merged-change", status: "merged", branch: "reused", head_sha: "head", merge_base_sha: "base",
        };
        if (path.includes("/git/")) {
            const params = new URL(path, "https://example.test").searchParams;
            assert.equal(params.get("ref"), "head");
            assert.equal(params.get("notRef"), "base");
            return { commits: [] };
        }
        assert.deepEqual(body.trailIds, ["merged-change"]);
        return { items: [] };
    }, "repo", "19");
    assert.deepEqual(result, { items: [] });
});

test("memories fail explicitly for incomplete membership, repeated cursors, or upstream errors", async () => {
    for (const failure of ["rows", "cursor", "api"]) {
        await assert.rejects(readChangeMemories(async path => {
            if (path.endsWith("/changes/37")) return { number: 37, id: "change", status: "open", branch: "feature", base: "main" };
            if (failure === "api") throw new Error("Forbidden");
            if (path.includes("/git/")) return {
                commits: [{ sha: "a" }], ...(failure === "cursor" ? { nextPageToken: "same" } : {}),
            };
            return { rows: {} };
        }, "repo", "37"), failure === "api" ? /Forbidden/ : failure === "cursor" ? /pagination token/ : /membership changed/);
    }
});

test("disconnected changes do not expose repository-wide memories", async () => {
    let calls = 0;
    const result = await readChangeMemories(async () => {
        calls++;
        return { number: 37, id: "change", status: "open", branch: null };
    }, "repo", "37");
    assert.deepEqual(result, { items: [] });
    assert.equal(calls, 1);
});
