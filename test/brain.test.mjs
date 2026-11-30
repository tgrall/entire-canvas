import { test } from "node:test";
import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { brainArgs, readBrainCommand, createBrainViewer, shellQuote } from "../brain.mjs";

test("Brain commands treat text as data and reject unsupported commands and malformed IDs", () => {
    assert.deepEqual(brainArgs("query", "--help"), ["brain", "query", "--json", "--", "--help"]);
    assert.deepEqual(brainArgs("multi-get", "fact:one\ndoc:two"), ["brain", "multi-get", "--json", "--", "fact:one", "doc:two"]);
    for (const [command, input] of [["reset", ""], ["get", "../secrets"], ["get", "fact:a doc:b"], ["brief", "  "], ["query", "\u0000"]]) {
        assert.throws(() => brainArgs(command, input));
    }
    assert.equal(shellQuote("a'b"), "'a'\\''b'");
});

test("Brain preserves partial retrieval results and reports missing IDs, without masking other failures", async () => {
    const data = { missing: ["fact:missing"], results: [{ id: "fact:found" }] };
    const failure = Object.assign(new Error("not found"), { code: 1, stdout: JSON.stringify(data) });
    const result = await readBrainCommand(async () => { throw failure; }, "multi-get", "fact:found fact:missing");
    assert.deepEqual(result.data, data);
    assert.match(result.warning, /fact:missing/);
    await assert.rejects(readBrainCommand(async () => { throw failure; }, "query", "test"), /not found/);
    await assert.rejects(readBrainCommand(async () => "not json", "overview"), /invalid Brain JSON/);
});

function fakeProcess() {
    const proc = Object.assign(new EventEmitter(), {
        pid: 12345, exitCode: null, signalCode: null, stdout: new PassThrough(), stderr: new PassThrough(),
    });
    proc.kill = signal => {
        proc.signalCode = signal;
        queueMicrotask(() => proc.emit("exit", null, signal));
        return true;
    };
    return proc;
}

test("Brain visualization deduplicates concurrent starts, checks readiness, and stops only its process", async () => {
    let launches = 0, checks = 0, proc;
    const viewer = createBrainViewer("/repo", async () => "/bin/entire", (cli, args, options) => {
        launches++;
        assert.equal(cli, "/bin/entire");
        assert.deepEqual(args, ["brain", "viz", "--no-open", "--port", "0"]);
        assert.equal(options.cwd, "/repo");
        proc = fakeProcess();
        queueMicrotask(() => proc.stdout.write("Serving http://127.0.0.1:1234\n"));
        return proc;
    }, async () => { checks++; return { ok: true }; });
    const [a, b] = await Promise.all([viewer.start(), viewer.start()]);
    assert.equal(launches, 1);
    assert.equal(checks, 1);
    assert.equal(a.url, b.url);
    assert.equal(a.starting, false);
    assert.equal(viewer.state().running, true);
    await viewer.start();
    assert.equal(launches, 1);
    await viewer.stop();
    assert.equal(proc.signalCode, "SIGTERM");
    assert.equal(viewer.state().running, false);
    assert.equal(viewer.state().url, undefined);
});

test("Brain visualization surfaces spawn failures", async () => {
    const viewer = createBrainViewer("/repo", async () => "missing", () => {
        const proc = fakeProcess();
        proc.pid = undefined;
        queueMicrotask(() => proc.emit("error", new Error("CLI not found")));
        return proc;
    });
    await assert.rejects(viewer.start(), /CLI not found/);
    assert.equal(viewer.state().running, false);
    assert.match(viewer.state().error, /CLI not found/);
    await viewer.stop();
    assert.equal(viewer.state().error, undefined);
});

test("Brain visualization clears a dead server URL and can restart after an unexpected exit", async () => {
    let proc, launches = 0;
    const viewer = createBrainViewer("/repo", async () => "entire", () => {
        launches++;
        proc = fakeProcess();
        queueMicrotask(() => proc.stdout.write("Serving http://127.0.0.1:1234\n"));
        return proc;
    }, async () => ({ ok: true }));
    await viewer.start();
    proc.exitCode = 1;
    proc.emit("exit", 1, null);
    assert.equal(viewer.state().running, false);
    assert.equal(viewer.state().url, undefined);
    assert.match(viewer.state().error, /stopped/);
    try {
        await viewer.start();
        assert.equal(launches, 2);
        assert.equal(viewer.state().error, undefined);
    } finally { await viewer.stop(); }
});
