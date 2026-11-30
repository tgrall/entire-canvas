import { strict as assert } from "node:assert";
import { test } from "node:test";
import { createExplorer, parseRemote } from "../explorer.mjs";
import { changeDiffUrl, findingDiffUrl } from "../ui/finding-link.mjs";
import { queueFindingPrompt, queueOpenFindingsPrompt } from "../finding-prompt.mjs";
import { entireRepositoryUrl } from "../ui/external-link.mjs";
import { createSearchQueue } from "../search.mjs";

test("search uses compact JSON and safely passes text and filters to the CLI", async () => {
    const calls = [];
    const result = { results: [
        { type: "checkpoint", id: "abcdef123456", repo: "acme/widget", snippet: "matching text" },
        { type: "session", id: "session-1", repo: "acme/widget" },
        { type: "commit", id: "a".repeat(40), repo: "acme/widget" },
    ], total: 3 };
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        return JSON.stringify(result);
    }, "entire");
    const params = { q: ' retry "backoff" author:alice ', author: "Alice Smith", date: "week", branch: "feature/retry" };
    assert.deepEqual(await explorer.read("search", params), result);
    assert.deepEqual(calls, [["entire", "search", 'retry "backoff" author:alice', "--json", "--compact",
        "--author=Alice Smith", "--date=week", "--branch=feature/retry"]]);
    for (const invalid of [{ q: "" }, { q: 42 }, { q: "x\n--help" }, { date: "yesterday" }, { author: "a".repeat(513) }]) {
        await assert.rejects(explorer.read("search", { ...params, ...invalid }), /search/);
    }
    assert.equal(calls.length, 1);
    for (const output of [{}, { results: [], total: -1 }, { results: [{ type: "session", id: "../bad", repo: "acme/widget" }], total: 1 }]) {
        const invalid = createExplorer("/repo", async () => JSON.stringify(output), "entire");
        await assert.rejects(invalid.read("search", { q: "retry" }), /unrecognized search results/);
    }
});

test("Send to Copilot queues only the top five IDs from the displayed search revision", async () => {
    const sent = [];
    let rows = Array.from({ length: 7 }, (_, index) => ({ id: `session-${index}`, type: "session", repo: "acme/widget", title: "Not prompt instructions" }));
    const queue = createSearchQueue(async () => ({ results: rows, total: rows.length }), async options => sent.push(options));
    const request = { method: "POST", headers: { "x-entire-canvas-action": "send-search" } };
    const page = await queue.search({ q: "retry", branch: "main" });
    const params = { revision: String(page.revision) };
    assert.equal((await queue.queue({ ...request, method: "GET" }, params)).status, 405);
    assert.equal((await queue.queue({ ...request, headers: {} }, params)).status, 405);
    assert.equal((await queue.queue(request, { revision: "0" })).status, 409);
    assert.equal(sent.length, 0);
    assert.deepEqual(await queue.queue(request, params), { status: 202, body: { queued: true, count: 5 } });
    assert.equal(sent[0].mode, "enqueue");
    const context = JSON.parse(sent[0].prompt.slice(sent[0].prompt.indexOf("{")));
    assert.deepEqual(context, { query: { q: "retry", branch: "main" },
        results: rows.slice(0, 5).map(({ id, type, repo }) => ({ id, type, repo })) });
    rows = rows.slice(0, 1);
    const single = await queue.search({ q: "narrow" });
    assert.equal((await queue.queue(request, params)).status, 409);
    assert.equal((await queue.queue(request, { revision: String(single.revision) })).body.count, 1);
    rows = [];
    const empty = await queue.search({ q: "none" });
    assert.equal((await queue.queue(request, { revision: String(empty.revision) })).status, 400);
});

test("search queue rejects outdated and failed searches and propagates delivery failures", async () => {
    let resolve;
    const pending = new Promise(done => { resolve = done; });
    const result = { results: [{ id: "session-1", type: "session", repo: "acme/widget" }], total: 1 };
    const queue = createSearchQueue(async (_, { q }) => {
        if (q === "slow") return pending;
        if (q === "failure") throw new Error("Search offline");
        return result;
    }, async () => { throw new Error("Send failed"); });
    const slow = queue.search({ q: "slow" });
    const latest = await queue.search({ q: "fast" });
    resolve(result);
    const stale = await slow;
    const request = { method: "POST", headers: { "x-entire-canvas-action": "send-search" } };
    assert.equal((await queue.queue(request, { revision: String(stale.revision) })).status, 409);
    await assert.rejects(queue.queue(request, { revision: String(latest.revision) }), /Send failed/);
    await assert.rejects(queue.search({ q: "failure" }), /Search offline/);
    assert.equal((await queue.queue(request, { revision: String(latest.revision) })).status, 409);
});

test("commit search hits use checkpoint detail's commit lookup", async () => {
    const calls = [], id = "a".repeat(40);
    const explorer = createExplorer("/repo", async (_, args) => {
        calls.push(args);
        return args.includes("--json") ? '{"checkpoint_id":"abcdef123456"}' : "Transcript";
    }, "entire");
    assert.deepEqual(await explorer.read("checkpoint", { id }), { metadata: { checkpoint_id: "abcdef123456" }, text: "Transcript" });
    assert.ok(calls.every(args => args[2] === "--commit" && args[3] === id));
});

test("builds safe repository and item links for Entire.com", () => {
    assert.equal(entireRepositoryUrl("gh/acme", "widget"), "https://entire.com/gh/acme/widget");
    assert.equal(entireRepositoryUrl("et/team", "widget", "/trails/54"), "https://entire.com/et/team/widget/trails/54");
    assert.equal(entireRepositoryUrl("gh/acme", "widget", "/session/session-1"), "https://entire.com/gh/acme/widget/session/session-1");
    assert.equal(entireRepositoryUrl("gh/acme", "widget", "/../other"), null);
    assert.equal(entireRepositoryUrl("https://evil.example/gh/acme", "widget"), null);
});

test("Fix open findings queues one scoped prompt with separate commits and verified resolutions", async () => {
    const sent = [];
    const send = async message => sent.push(message);
    const request = { method: "POST", headers: { "x-entire-canvas-action": "fix-open-findings" } };
    const params = { project: "gh/windr-app", repository: "windr-next", id: "37" };
    assert.equal((await queueOpenFindingsPrompt({ ...request, method: "GET" }, params, send)).status, 405);
    assert.equal((await queueOpenFindingsPrompt({ ...request, headers: {} }, params, send)).status, 405);
    for (const invalid of [{ project: "gh/foo\ninject" }, { repository: "../other" }, { id: "0" }]) {
        assert.equal((await queueOpenFindingsPrompt(request, { ...params, ...invalid }, send)).status, 400);
    }
    assert.deepEqual(sent, []);
    assert.deepEqual(await queueOpenFindingsPrompt(request, params, send), { status: 202, body: { queued: true } });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].mode, "enqueue");
    assert.match(sent[0].prompt, /Open Entire findings for change `windr-next\/37` in project `gh\/windr-app`, including every page/);
    assert.match(sent[0].prompt, /Exclude stale, resolved, and dismissed findings/);
    assert.match(sent[0].prompt, /own commit, verify the fix, and then mark that finding as resolved/);
});

test("Fix me queues only the requested finding prompt in Copilot", async () => {
    const sent = [];
    const send = async options => sent.push(options);
    const request = { method: "POST", headers: { "x-entire-canvas-action": "fix-finding" } };
    const id = "01KAB12345";
    assert.equal((await queueFindingPrompt({ ...request, method: "GET" }, id, send)).status, 405);
    assert.equal((await queueFindingPrompt({ ...request, headers: {} }, id, send)).status, 405);
    assert.equal((await queueFindingPrompt(request, `${id}\n`, send)).status, 400);
    assert.equal(sent.length, 0);
    assert.equal((await queueFindingPrompt(request, id, send, " Missing\n input check ")).status, 202);
    await queueFindingPrompt(request, id, send);
    await queueFindingPrompt(request, id, send, "x".repeat(50));
    await queueFindingPrompt(request, id, send, `${"x".repeat(49)}😀z`);
    await queueFindingPrompt(request, id, send, '`TraceKind` and "aliases"');
    assert.deepEqual(sent, [
        { prompt: `Address Entire finding \`${id}\` *"Missing input check"*, then mark it as resolved.`, mode: "enqueue" },
        { prompt: `Address Entire finding \`${id}\`, then mark it as resolved.`, mode: "enqueue" },
        { prompt: `Address Entire finding \`${id}\` *"${"x".repeat(50)}"*, then mark it as resolved.`, mode: "enqueue" },
        { prompt: `Address Entire finding \`${id}\` *"${"x".repeat(49)}😀..."*, then mark it as resolved.`, mode: "enqueue" },
        { prompt: `Address Entire finding \`${id}\` *"\\\`TraceKind\\\` and \\"aliases\\""*, then mark it as resolved.`, mode: "enqueue" },
    ]);
});

test("recognizes only hosted Entire remotes", () => {
    assert.deepEqual(parseRemote("entire://host/gh/acme/widget.git"), { project: "gh/acme", repo: "gh/acme/widget" });
    assert.deepEqual(parseRemote("entire://host/et/team/widget/"), { project: "et/team", repo: "et/team/widget" });
    assert.equal(parseRemote("https://github.com/acme/widget.git"), null);
    assert.equal(parseRemote("entire://host/gh/-bad/widget"), null);
});

test("finding links open the hosted change diff at the review comment", () => {
    const change = "https://entire.com/gh/acme/-/trails/54/changes/widget/37";
    assert.equal(changeDiffUrl(change), `${change}/diff`);
    assert.equal(changeDiffUrl(`${change}/`), `${change}/diff`);
    assert.equal(changeDiffUrl(`${change}/diff`), null);
    assert.equal(changeDiffUrl("https://example.com/change/37"), null);
    const comment = "01M7MVE231145870D9FAJ3TG44";
    assert.equal(findingDiffUrl(`${change}/`, comment), `${change}/diff?comment=${comment}`);
    assert.equal(findingDiffUrl(change, undefined), null);
    assert.equal(findingDiffUrl(change.replace("entire.com", "entire.com.example.org"), comment), null);
});

test("refreshes merge readiness for the selected change in its jurisdiction", async () => {
    const calls = [];
    const readiness = { mergeable: false, gates: [{ gate_type: "checks", status: "skipped" }] };
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        return JSON.stringify(args.at(-1).endsWith("/mergeability")
            ? readiness : { status: "open", ready_for_review: true });
    }, "entire");
    const params = { id: "37", repositoryId: "01KAB123450000000000000001", jurisdiction: "us" };
    await assert.rejects(explorer.read("change-mergeability", { ...params, id: "37/checks" }), /Invalid change reference/);
    assert.deepEqual(await explorer.read("change-mergeability", params), { ...readiness, ready_for_review: true });
    assert.deepEqual(calls, [
        ["entire", "api", "--jurisdiction", "us", "--method", "GET",
            `/api/v1/repos/${params.repositoryId}/changes/37`],
        ["entire", "api", "--jurisdiction", "us", "--method", "GET",
            `/api/v1/repos/${params.repositoryId}/changes/37/mergeability`],
    ]);
});

test("reads a change's agent runs, keeping valid agents and labelling legacy history as readings", async () => {
    const calls = [];
    const agent = name => ({ agent: { id: `id-${name}`, name, preset: null }, signal: { value_type: "boolean", polarity: "lower_is_better" },
        reading: null, trend_delta: null, history: [{ run_id: "run-1", boolean_value: false }, { kind: "canceled", run_id: "run-2" }] });
    const monitor = { key: "slop", label: "Slop", value_type: "size", polarity: "lower_is_better", state: "evaluated" };
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        return JSON.stringify({ status: "open", agents: [agent("Code review"), { ...agent("Broken"), signal: { value_type: "score" } }],
            monitors: [monitor, { key: "drift" }] });
    }, "entire");
    const params = { id: "37", repositoryId: "01KAB123450000000000000001", jurisdiction: "us" };
    await assert.rejects(explorer.read("change-agents", { ...params, id: "37?x=1" }), /Invalid change reference/);
    const result = await explorer.read("change-agents", params);
    assert.deepEqual(calls, [["entire", "api", "--jurisdiction", "us", "--method", "GET",
        `/api/v1/repos/${params.repositoryId}/changes/37?agent_history=runs`]]);
    assert.equal(result.status, "open");
    assert.deepEqual(result.agents.map(item => [item.agent.name, item.latest_run, item.waiting_for, item.history.map(entry => entry.kind)]),
        [["Code review", null, null, ["reading", "canceled"]]]);
    assert.deepEqual(result.monitors, [monitor]);
});

test("reads finding replies and a lifecycle note from the change's discussion", async () => {
    const repositoryId = "01KAB123450000000000000001";
    const discussionId = "01KAB123450000000000000002";
    const messages = [{ author: "reviewer", body: "Thanks!" }];
    const calls = [];
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        return JSON.stringify({ discussion: { id: discussionId, review_comment: {
            status: "resolved", status_reason: "Fixed in the latest commit.",
            status_actor_identity: { display_name: "Maintainer" },
            status_changed_at: "2026-11-18T08:00:00Z",
        } }, messages });
    }, "entire");
    const params = { id: "37", repositoryId, discussionId, jurisdiction: "us" };
    await assert.rejects(explorer.read("finding-discussion", { ...params, discussionId: "../other" }), /Invalid finding discussion reference/);
    await assert.rejects(explorer.read("finding-discussion", { ...params, jurisdiction: "--wrong" }), /Invalid Entire jurisdiction/);
    assert.deepEqual(await explorer.read("finding-discussion", params), {
        messages, statusNote: { author: "Maintainer", body: "Fixed in the latest commit.",
            created_at: "2026-11-18T08:00:00Z", status: "resolved" },
    });
    assert.deepEqual(calls, [["entire", "api", "--jurisdiction", "us", "--method", "GET",
        `/api/v1/repos/${repositoryId}/changes/37/discussions/${discussionId}`]]);
});

function fixture(remote = "entire://host/gh/acme/widget") {
    const calls = [];
    const execute = async (command, args) => {
        calls.push([command, ...args]);
        if (command === "git") return remote;
        if (args[0] === "status") return '{"enabled":true}';
        if (args[0] === "session") return '[{"session_id":"session-1"}]';
        if (args[0] === "checkpoint") return args.includes("--checkpoint") ? (args.includes("--json") ? '{"checkpoint_id":"abcdef123456"}' : "Transcript") : '[]';
        if (args[0] === "trail") {
            if (args[1] === "finding") return '{"findings":[{"id":"finding-1"}],"has_more":true,"next_cursor":"next"}';
            return args[1] === "show" ? '{"number":28,"changes":[]}' : '{"items":[]}';
        }
        throw new Error("unexpected command");
    };
    return { explorer: createExplorer("/repo", execute, "entire"), calls };
}

test("overview does not load sessions or trails", async () => {
    const { explorer, calls } = fixture();
    const result = await explorer.overview();
    assert.equal(result.hosted, true);
    assert.deepEqual(result.checkpoints, []);
    assert.equal(calls.some(call => call[1] === "session" || call[1] === "trail"), false);
});

test("disabled projects get status without running checkpoint commands", async () => {
    const calls = [];
    const explorer = createExplorer("/session/worktree", async (command, args, cwd) => {
        calls.push({ command, args, cwd });
        if (command === "git") throw new Error("fatal: No such remote 'origin'");
        if (args[0] === "status") return '{"enabled":false,"error":"not set up"}';
        throw new Error("Disabled projects must not load checkpoints.");
    }, "entire");
    const result = await explorer.overview();
    assert.equal(result.repoPath, "/session/worktree");
    assert.equal(result.status.enabled, false);
    assert.equal(result.cliAvailable, true);
    assert.equal(result.hosted, false);
    assert.deepEqual(result.checkpoints, []);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.cwd === "/session/worktree"));
});

test("setup progress verifies local and hosted results without loading checkpoints or mutating state", async () => {
    let enabled = false, pushed = false, hasTrail = false, offline = false;
    const calls = [];
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        if (command === "git" && args[0] === "remote") return "entire://host/gh/acme/widget";
        if (command === "git" && args[0] === "status") return pushed
            ? "# branch.upstream origin/feature\n# branch.ab +0 -0\n"
            : "# branch.upstream origin/feature\n# branch.ab +1 -0\n";
        if (args[0] === "status") return JSON.stringify({ enabled, agents: enabled ? ["Copilot CLI"] : null });
        if (args[0] === "plugin" && args[1] === "list") return "Managed plugin directory: /x\n\n  brain   v0.5.1   → /x/entire-brain\n";
        if (args[0] === "brain") return '{"brain":{"manifest_state":"current"},"hosted":{"state":"disconnected"}}';
        if (args[0] === "trail" && args[1] === "list") {
            if (offline) throw new Error("Network unavailable.");
            return JSON.stringify({ items: hasTrail ? [{ number: 1 }] : [] });
        }
        throw new Error("Unexpected progress command.");
    }, "entire");
    let result = await explorer.read("setup-progress");
    assert.equal(result.checks.sessions.complete, false);
    assert.equal(result.checks.agents.complete, false);
    assert.equal(calls.some(call => call[1] === "trail" || call[1] === "brain"), false);
    assert.equal(result.checks["brain-install"].complete, true);
    assert.match(result.checks["brain-install"].detail, /v0\.5\.1/);
    enabled = true;
    result = await explorer.read("setup-progress");
    assert.equal(result.checks.agents.complete, true);
    assert.equal(result.checks.publish.complete, false);
    assert.equal(result.checks.trail.complete, false);
    assert.equal(result.checks["brain-setup"].complete, true);
    assert.equal(result.checks["brain-connect"].complete, false);
    pushed = true;
    hasTrail = true;
    result = await explorer.read("setup-progress");
    assert.equal(result.checks.publish.complete, true);
    assert.equal(result.checks.trail.complete, true);
    offline = true;
    result = await explorer.read("setup-progress");
    assert.equal(result.checks.trail.complete, null);
    assert.match(result.checks.trail.detail, /Network unavailable/);
    assert.equal(result.checks.publish.complete, true);
    assert.equal(calls.some(call => call.includes("checkpoint") || call.includes("push") || call.includes("create")), false);
});

test("cloud checks independently verify sign-in and native or mirrored repository readiness in the current checkout", async () => {
    let signedIn = true;
    let repo = { repo: "/gh/acme/widget", status: "ready", placements: [{ status: "ready" }] };
    const calls = [];
    const explorer = createExplorer("/checkout", async (command, args, cwd) => {
        assert.equal(cwd, "/checkout");
        calls.push(args.join(" "));
        if (args[0] === "auth") return JSON.stringify({ logged_in: signedIn, user: "private-user" });
        if (repo instanceof Error) throw repo;
        return JSON.stringify(repo);
    }, "entire");
    const first = await explorer.read("setup-cloud");
    assert.deepEqual(calls.sort(), ["auth status --json", "repo view --json"]);
    assert.equal(first.login.complete, true);
    assert.ok(!JSON.stringify(first).includes("private-user"));
    assert.equal(first.hosting.complete, true);
    assert.match(first.hosting.detail, /GitHub mirror/);
    signedIn = false;
    repo = { repo: "/et/acme/widget", placements: [{ status: "ready" }] };
    const native = await explorer.read("setup-cloud");
    assert.equal(native.login.complete, false);
    assert.equal(native.hosting.complete, true);
    assert.match(native.hosting.detail, /Entire-native repository/);
    repo.status = "provisioning";
    const provisioning = (await explorer.read("setup-cloud")).hosting;
    assert.equal(provisioning.complete, true, "a created repository attached to this checkout completes hosting");
    assert.match(provisioning.detail, /attached to this checkout \(provisioning\)/);
    signedIn = true;
    for (const [message, expected, detail] of [
        ['no repo matching "acme/widget" visible from your login', false, /visible to this login/],
        ["not in a git repository; pass /gh/<owner>/<repo> explicitly", false, /not a Git repository/],
        ['remote "origin" not found; pass /et/<project>/<repo> explicitly', false, /no origin/],
        ["Connection timed out", null, /Connection timed out/],
    ]) {
        repo = new Error(message);
        const { login, hosting } = await explorer.read("setup-cloud");
        assert.equal(login.complete, true);
        assert.equal(hosting.complete, expected);
        assert.match(hosting.detail, detail);
    }
});

test("missing CLI and non-Git projects expose onboarding without hiding other failures", async () => {
    let statusError = Object.assign(new Error("Entire CLI not found."), { code: "ENTIRE_NOT_FOUND" });
    const explorer = createExplorer("/session/folder", async command => {
        if (command === "git") throw new Error("fatal: not a git repository (or any of the parent directories): .git");
        throw statusError;
    }, "entire");
    const result = await explorer.overview();
    assert.equal(result.cliAvailable, false);
    assert.equal(result.status.error, "Entire CLI not found.");
    assert.equal(result.hosted, false);
    assert.deepEqual(result.checkpoints, []);
    statusError = new Error("Permission denied.");
    await assert.rejects(explorer.overview(), /Permission denied/);
});

test("loads checkpoint detail and rejects untrusted identifiers", async () => {
    const { explorer, calls } = fixture();
    assert.deepEqual(await explorer.read("checkpoint", { id: "abcdef123456" }), {
        metadata: { checkpoint_id: "abcdef123456" }, text: "Transcript",
    });
    await assert.rejects(explorer.read("checkpoint", { id: "--generate" }), /Invalid checkpoint ID/);
    await assert.rejects(explorer.read("trail", { id: "--help" }), /Invalid trail number/);
    assert.equal(calls.some(call => call.includes("--generate") || call.includes("--help")), false);
});

test("sessions and hosted trails are explicitly requested", async () => {
    const { explorer, calls } = fixture();
    assert.deepEqual(await explorer.read("sessions"), [{ session_id: "session-1" }]);
    await explorer.read("trails");
    assert.ok(calls.some(call => call.join(" ").includes("trail list --project gh/acme --repo gh/acme/widget")));
    const local = fixture("https://github.com/acme/widget");
    await assert.rejects(local.explorer.read("trails"), /entire:\/\/ origin/);
    assert.equal(local.calls.some(call => call[1] === "trail"), false);
});

test("reports invalid JSON and rejects relative paths", async () => {
    assert.throws(() => createExplorer("."), /absolute/);
    const explorer = createExplorer("/repo", async () => "not json", "entire");
    await assert.rejects(explorer.read("sessions"), /invalid JSON/);
});

test("change sessions are read from the selected change and expose only list metadata", async () => {
    const calls = [];
    const session = { sessionId: "session-37", displayName: "Fix login", agent: "Copilot CLI", model: "auto", stepCount: 1 };
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args);
        return JSON.stringify({ sessions: [{ ...session, prompt: "Not list metadata" }], history_complete: false });
    }, "entire");
    const params = { repository: "another-repo", id: "37" };
    await assert.rejects(explorer.read("change-sessions", { ...params, id: "bad" }), /Invalid trail number/);
    assert.deepEqual(await explorer.read("change-sessions", params), { items: [session], incomplete: true });
    assert.deepEqual(calls, [["trail", "sessions", "another-repo/37", "--project", "gh/acme", "--json"]]);
});

test("hosted sessions apply filters before pagination and return display metadata only", async () => {
    const calls = [];
    const id = "01KAB123450000000000000001";
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args);
        if (args.includes("--to")) return JSON.stringify({ id, jurisdiction: "eu" });
        return JSON.stringify({
            sessions: [{ sessionId: "session-1", displayName: "Fix login", prompt: "Not list metadata", checkpointCount: 2 }],
            facets: { agents: ["Copilot"] }, next_cursor: "another-page",
        });
    }, "entire");
    await assert.rejects(explorer.read("hosted-sessions", { isReview: "yes" }), /Invalid session filter/);
    const result = await explorer.read("hosted-sessions", { branch: "feature/a", agent: "Copilot", isReview: "false", cursor: "a+b" });
    assert.deepEqual(calls, [
        ["api", "--to", "core", "/api/v1/repos/{repo_id}"],
        ["api", "--jurisdiction", "eu", `/api/v1/repos/${id}/sessions?scope=all&limit=30&includeFacets=true&branch=feature%2Fa&agent=Copilot&isReview=false&cursor=a%2Bb`],
    ]);
    assert.equal(result.repositoryId, id);
    assert.equal(result.repository, "widget");
    assert.equal(result.cursor, "another-page");
    assert.equal(result.items[0].checkpointCount, 2);
    assert.equal("prompt" in result.items[0], false);
    assert.deepEqual(result.facets.agents, ["Copilot"]);
});

test("hosted session lookup uses the selected repository and validates the returned session ID", async () => {
    const id = "7dfc230d-58c8-4fc1-93f8-5758e788409f";
    const repositoryId = "01KAB123450000000000000001";
    const calls = [];
    let responseId = id;
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args);
        return JSON.stringify({ sessionId: responseId, displayName: "Fix login", prompt: "Not display metadata" });
    }, "entire");
    const params = { id, repositoryId, repository: "another-repo", jurisdiction: "us" };
    await assert.rejects(explorer.read("hosted-session", { ...params, id: "../session" }), /Invalid hosted session reference/);
    const detail = await explorer.read("hosted-session", params);
    assert.deepEqual(calls, [["api", "--jurisdiction", "us", "--method", "GET", `/api/v1/repos/${repositoryId}/sessions/${id}`]]);
    assert.equal(detail.id, id);
    assert.equal(detail.url, `https://entire.com/gh/acme/another-repo/session/${id}`);
    assert.equal(Object.hasOwn(detail, "prompt"), false);
    responseId = "different-session";
    await assert.rejects(explorer.read("hosted-session", params), /unrecognized session/);
});

test("session transcript reads the hosted transcript and orders deduplicated messages", async () => {
    const id = "7dfc230d-58c8-4fc1-93f8-5758e788409f";
    const repositoryId = "01KAB123450000000000000001";
    const calls = [];
    let response = {
        status: "complete", sessionId: id, session: { displayName: "Fix login", agent: "Copilot", prompt: "hidden" },
        sessions: [
            { messages: [{ id: "m2", role: "assistant", content: "done", timestamp: "2025-01-01T00:00:02Z" }] },
            { messages: [
                { id: "m1", role: "user", content: "fix it", timestamp: "2025-01-01T00:00:01Z" },
                { id: "m2", role: "assistant", content: "duplicate", timestamp: "2025-01-01T00:00:02Z" },
            ], parsingWarning: "partial" },
        ],
        checkpoints: [{ checkpointId: "abc123", timestamp: "2025-01-01T00:00:03Z", authorUsername: "hidden" }, { checkpointId: 1 }],
    };
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args);
        return JSON.stringify(response);
    }, "entire");
    const params = { id, repositoryId, repository: "widget", jurisdiction: "us" };
    const result = await explorer.read("session-transcript", params);
    assert.deepEqual(calls, [["api", "--jurisdiction", "us", `/api/v1/repos/${repositoryId}/sessions/${id}/transcript`]]);
    assert.deepEqual(result.messages.map(message => [message.id, message.content]), [["m1", "fix it"], ["m2", "done"]]);
    assert.equal(result.session.displayName, "Fix login");
    assert.equal(result.session.authorUsername, "hidden");
    assert.equal(Object.hasOwn(result.session, "prompt"), false);
    assert.deepEqual(result.checkpoints.map(checkpoint => checkpoint.checkpointId), ["abc123"]);
    assert.equal(Object.hasOwn(result.checkpoints[0], "authorUsername"), false);
    assert.equal(result.parsingWarning, "partial");
    response.checkpoints = [];
    assert.equal((await explorer.read("session-transcript", params)).session.authorUsername, null);
    response = { status: "pending", sessionId: id };
    assert.deepEqual(await explorer.read("session-transcript", params), {
        id, url: `https://entire.com/gh/acme/widget/session/${id}`, repository: "widget", repositoryId, jurisdiction: "us", status: "pending",
    });
});

test("session subagents paginate, validate IDs, and surface API errors", async () => {
    const id = "7dfc230d-58c8-4fc1-93f8-5758e788409f";
    const repositoryId = "01KAB123450000000000000001";
    const path = `/api/v1/repos/${repositoryId}/sessions/${id}`;
    const calls = [];
    let pages;
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args.at(-1));
        const url = args.at(-1);
        if (url.includes("/transcript")) {
            throw Object.assign(new Error("exit 1"), { stdout: JSON.stringify({ error: "subagent transcript is empty or was not captured" }) });
        }
        return JSON.stringify(pages.shift());
    }, "entire");
    const params = { id, repositoryId, repository: "widget", jurisdiction: "us" };
    pages = [
        { sessionId: id, subagents: [{ subagentId: "a", toolUseId: "tool-1" }], nextCursor: "c1" },
        { sessionId: id, subagents: [{ subagentId: "a" }, { subagentId: "b" }], nextCursor: null },
    ];
    const { subagents } = await explorer.read("session-subagents", params);
    assert.deepEqual(subagents.map(summary => summary.subagentId), ["a", "b"]);
    assert.deepEqual(calls, [`${path}/subagents?limit=200`, `${path}/subagents?limit=200&cursor=c1`]);
    pages = [{ sessionId: id, subagents: [], nextCursor: "c1" }, { sessionId: id, subagents: [], nextCursor: "c1" }];
    await assert.rejects(explorer.read("session-subagents", params), /repeated a subagent page cursor/);
    await assert.rejects(explorer.read("session-subagents", { ...params, subagentId: "../x" }), /Invalid subagent reference/);
    calls.length = 0;
    await assert.rejects(explorer.read("session-subagents", { ...params, subagentId: "agent 1" }), /^Error: subagent transcript is empty or was not captured$/);
    assert.deepEqual(calls, [`${path}/subagents/agent%201/transcript`]);
});

test("local session detail reads entire session info as JSON", async () => {
    const id = "7dfc230d-58c8-4fc1-93f8-5758e788409f";
    const calls = [];
    const explorer = createExplorer("/repo", async (command, args) => {
        calls.push([command, ...args]);
        return JSON.stringify({ session_id: id, agent: "Copilot", files_touched: ["a.js"] });
    }, "entire");
    await assert.rejects(explorer.read("local-session", { id: "--help" }), /Invalid session ID/);
    const info = await explorer.read("local-session", { id });
    assert.deepEqual(calls, [["entire", "session", "info", id, "--json"]]);
    assert.deepEqual(info.files_touched, ["a.js"]);
});

test("trail detail and paginated change activity are read independently", async () => {
    const { explorer, calls } = fixture();
    assert.deepEqual(await explorer.read("trail", { id: "28" }), {
        detail: { number: 28, changes: [] }, repository: "widget",
    });

    assert.equal(calls.some(call => call[2] === "timeline"), false);
    await explorer.read("change-activity", { id: "12", repository: "other-repo", pageToken: "page=2" });
    assert.deepEqual(calls.at(-1), ["entire", "trail", "timeline", "other-repo/12", "--project", "gh/acme", "--json", "--limit", "20", "--page-token=page=2"]);
    await assert.rejects(explorer.read("change-activity", { id: "12", repository: "--repo" }), /Invalid change repository/);
});

test("loads assignee profiles from the matching read-only trail endpoint", async () => {
    const profiles = [{ accountId: "account-1", login: "octocat", displayName: "Octo Cat" }];
    let response = { number: 54, assigneeProfiles: profiles };
    const calls = [];
    const explorer = createExplorer("/repo", async (command, args) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        calls.push(args);
        return JSON.stringify(response);
    }, "entire");
    const params = { id: "54", jurisdiction: "us" };
    assert.deepEqual(await explorer.read("trail-assignees", params), profiles);
    assert.deepEqual(calls, [["api", "--jurisdiction", "us", "--method", "GET", "/api/v1/gh/acme/trails/54"]]);
    await assert.rejects(explorer.read("trail-assignees", { ...params, id: "../54" }), /Invalid trail number/);
    await assert.rejects(explorer.read("trail-assignees", { ...params, jurisdiction: "../us" }), /Invalid Entire jurisdiction/);
    response = { number: 55, assigneeProfiles: profiles };
    await assert.rejects(explorer.read("trail-assignees", params), /unrecognized trail assignee profiles/);
    response = { number: 54, assigneeProfiles: [null] };
    await assert.rejects(explorer.read("trail-assignees", params), /unrecognized trail assignee profiles/);
});

test("change lookup rejects a returned trail that does not contain the requested change", async () => {
    const { explorer, calls } = fixture();
    await assert.rejects(explorer.read("change-trail", { id: "12", repository: "widget" }), /unrecognized change trail/);
    assert.deepEqual(calls.at(-1), ["entire", "trail", "show", "widget/12", "--project", "gh/acme", "--json"]);
    await assert.rejects(explorer.read("change-trail", { id: "9007199254740992", repository: "widget" }), /Invalid trail number/);
});

test("closed and all trail filters use the matching CLI arguments", async () => {
    const { explorer, calls } = fixture();
    await explorer.read("trails", { status: "closed" });
    assert.equal(calls.at(-1).at(calls.at(-1).indexOf("--status") + 1), "closed");
    await explorer.read("trails", { status: "all" });
    assert.equal(calls.at(-1).includes("--status"), false);
    await explorer.read("trails", { status: "closed", pageToken: "page=2" });
    assert.deepEqual(calls.at(-1).slice(-6), ["--status", "closed", "--json", "--limit", "20", "--page-token=page=2"]);
    await assert.rejects(explorer.read("trails", { pageToken: "\n" }), /Invalid page token/);
    await assert.rejects(explorer.read("trails", { status: "unknown" }), /Invalid trail status/);
});

test("change findings use lifecycle and freshness filters and retain the cursor", async () => {
    const { explorer, calls } = fixture();
    const change = { id: "12", repository: "widget", pageToken: "first" };
    for (const [status, lifecycle, freshness, includeDismissed] of [
        ["open", "open", "current", false],
        ["resolved", "resolved", "any", false],
        ["stale", "open", "stale", false],
        ["dismissed", "dismissed", "any", true],
        ["all", "any", "any", true],
    ]) {
        assert.deepEqual(await explorer.read("change-findings", { ...change, status }), {
            items: [{ id: "finding-1" }], nextPageToken: "next",
        });

        assert.deepEqual(calls.at(-1), ["entire", "trail", "finding", "list", "widget/12", "--project", "gh/acme", "--json",
            "--status", lifecycle, "--freshness", freshness, "--limit", "20",
            ...(includeDismissed ? ["--include-dismissed"] : []), "--cursor=first"]);
    }
    await assert.rejects(explorer.read("change-findings", { ...change, status: "unknown" }), /Invalid findings filter/);
});

test("finding status pages include all lifecycles without returning finding text", async () => {
    let args;
    const explorer = createExplorer("/repo", async (command, input) => {
        if (command === "git") return "entire://host/gh/acme/widget";
        args = input;
        return JSON.stringify({
            findings: [{ id: "finding-1", status: "open", staleOutcome: "stale", body: "Large finding body" }],
            has_more: true, next_cursor: "second",
        });
    }, "entire");
    assert.deepEqual(await explorer.read("finding-status-page", { id: "12", repository: "widget", pageToken: "first" }), {
        items: [{ id: "finding-1", status: "open", staleOutcome: "stale" }], nextPageToken: "second",
    });
    assert.deepEqual(args.slice(7), ["--status", "any", "--freshness", "any", "--limit", "20", "--include-dismissed", "--cursor=first"]);
});
