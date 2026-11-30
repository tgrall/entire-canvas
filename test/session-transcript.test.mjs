import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
    editDiffLines, groupIntoTurns, normalizeMessage, tagWrappedPrompt, toolCallSummary, turnDuration, withSynthesizedLaunches,
} from "../session-transcript.mjs";

const message = (id, role, timestamp, extra = {}) => normalizeMessage({ id, role, content: id, timestamp, ...extra });

test("messages group into turns with checkpoints attached and durations", () => {
    const turns = groupIntoTurns([
        message("a0", "assistant", "2025-01-01T00:00:00Z"),
        message("u1", "user", "2025-01-01T00:00:01Z"),
        message("a1", "assistant", "2025-01-01T00:01:06Z"),
        message("u2", "user", "2025-01-01T00:02:00Z"),
    ], [{ checkpointId: "cp", timestamp: "2025-01-01T00:01:30Z" }]);
    assert.deepEqual(turns.map(turn => [turn.userMessage?.id ?? null, turn.assistantMessages.map(m => m.id), turn.checkpoints.map(c => c.checkpointId)]),
        [[null, ["a0"], []], ["u1", ["a1"], ["cp"]], ["u2", [], []]]);
    assert.equal(turnDuration(turns[1]), "1m 5s");
    assert.equal(turnDuration(turns[2]), null);
});

test("tool call summaries pick the meaningful input per category", () => {
    assert.equal(toolCallSummary({ name: "Edit", categories: ["fileEdits"], input: { file_path: "/src/app.js" } }), "app.js");
    assert.equal(toolCallSummary({ name: "Bash", categories: ["bash"], input: { command: "npm test" } }), "npm test");
    assert.equal(toolCallSummary({ name: "Grep", input: { pattern: "TODO" } }), "TODO");
    assert.equal(toolCallSummary({ name: "batch", input: {}, operations: [
        { name: "Read", categories: ["read"], input: { file_path: "/a/b.md" } }, { name: "Read", categories: ["read"], input: { file_path: "/c.md" } },
    ] }), "b.md (+1)");
});

test("edit diffs list removed then added lines under a hunk header", () => {
    assert.deepEqual(editDiffLines({ input: { old_string: "a\nb", new_string: "c" } }),
        [["@", "@@ -1,2 +1,1 @@"], ["-", "a"], ["-", "b"], ["+", "c"]]);
});

test("tag-wrapped prompts split leading context from the typed prompt", () => {
    assert.deepEqual(tagWrappedPrompt('<ide file="x">ctx <b>nested</b></ide>\n<paste>p</paste>\n\nDo it'),
        { context: '<ide file="x">ctx <b>nested</b></ide>\n<paste>p</paste>', remainingContent: "Do it" });
    assert.equal(tagWrappedPrompt("plain <b>text</b>"), null);
    assert.equal(tagWrappedPrompt("<open>never closed"), null);
});

test("subagents without a visible launching call get synthesized launch rows", () => {
    const messages = [message("u", "user", "2025-01-01T00:00:00Z", { toolCalls: [{ id: "t1", name: "Task", input: {} }] })];
    const result = withSynthesizedLaunches(messages, [
        { subagentId: "s1", toolUseId: "t1", startedAt: "2025-01-01T00:00:01Z" },
        { subagentId: "s2", taskDescription: "Explore", startedAt: "2025-01-01T00:00:02Z" },
    ]);
    assert.equal(result.length, 2);
    assert.deepEqual(result[1].toolCalls[0], { id: "s2", name: "Agent", input: { description: "Explore" }, timestamp: "2025-01-01T00:00:02Z" });
    assert.equal(withSynthesizedLaunches(messages, []), messages);
});
