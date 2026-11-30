import { execFile } from "node:child_process";
import { access, mkdtemp, writeFile, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";
import { readChangeMemories } from "./memories.mjs";
import { readBrainCommand } from "./brain.mjs";
import { searchArgs } from "./search.mjs";
import { orderSessionMessages } from "./session-transcript.mjs";

const exec = promisify(execFile);
export const checkpointId = /^(?:[0-9a-fA-F]{12}|[0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{26})$/;
export const sessionId = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
export const repositoryName = /^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/;
export const positiveNumber = /^[1-9][0-9]*$/;
const entireId = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const nullableString = value => (typeof value === "string" ? value : null);
const valueTypes = new Set(["percent", "size", "boolean"]);
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

// Mirrors Entire.com's trail-detail parsing: legacy history entries are readings, and one
// malformed agent is dropped rather than hiding every card.
export function changeAgents(agents) {
    if (!Array.isArray(agents)) return [];
    return agents.filter(agent => record(agent) && record(agent.agent) && typeof agent.agent.id === "string"
        && typeof agent.agent.name === "string" && record(agent.signal) && valueTypes.has(agent.signal.value_type)
        && (agent.reading === null || record(agent.reading)) && (agent.latest_run == null || record(agent.latest_run))
        && Array.isArray(agent.history))
        .map(agent => ({
            ...agent,
            latest_run: agent.latest_run ?? null,
            waiting_for: agent.waiting_for ?? null,
            history: agent.history.filter(record).map(entry => ({ ...entry, kind: entry.kind ?? "reading" })),
        }));
}

export function changeMonitors(monitors) {
    if (!Array.isArray(monitors)) return [];
    return monitors.filter(monitor => record(monitor) && typeof monitor.key === "string"
        && typeof monitor.label === "string" && valueTypes.has(monitor.value_type)
        && (monitor.history == null || Array.isArray(monitor.history)));
}
const subagentSummary = summary => ({
    subagentId: summary.subagentId,
    toolUseId: nullableString(summary.toolUseId),
    parentToolUseId: nullableString(summary.parentToolUseId),
    agent: nullableString(summary.agent),
    taskDescription: nullableString(summary.taskDescription),
    startedAt: nullableString(summary.startedAt),
    lastActivityAt: nullableString(summary.lastActivityAt),
    checkpointCount: Number.isSafeInteger(summary.checkpointCount) ? summary.checkpointCount : null,
});

async function run(command, args, cwd, timeout = 30000) {
    try {
        const { stdout } = await exec(command, args, {
            cwd, timeout, maxBuffer: 64 * 1024 * 1024,
            env: { ...process.env, GIT_TERMINAL_PROMPT: "0", NO_COLOR: "1" },
        });
        return stdout;
    } catch (error) {
        const failure = new Error(`${command} ${args.join(" ")}: ${String(error.stderr || error.stdout || error.message).trim()}`);
        failure.code = error.code;
        failure.stdout = error.stdout;
        throw failure;
    }
}

export async function locateEntire() {
    for (const candidate of ["entire", `${homedir()}/.local/bin/entire`, "/opt/homebrew/bin/entire", "/usr/local/bin/entire"]) {
        if (candidate === "entire") {
            try { await exec("which", [candidate]); return candidate; } catch { continue; }
        }
        try { await access(candidate, constants.X_OK); return candidate; } catch { continue; }
    }
    throw Object.assign(new Error("Entire CLI not found. Install it and make it available on PATH."), { code: "ENTIRE_NOT_FOUND" });
}

export function parseRemote(value) {
    const match = /^entire:\/\/[^/\s]+\/(gh|et)\/([^/\s]+)\/([^/\s]+?)\/?$/.exec(value.trim());
    if (!match) return null;
    const [, forge, owner, rawRepo] = match;
    const repo = rawRepo.replace(/\.git$/i, "");
    if (!repo || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(owner) || !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(repo)) return null;
    return { project: `${forge}/${owner}`, repo: `${forge}/${owner}/${repo}` };
}

export function createExplorer(repoPath, execute = run, cliPath) {
    if (!isAbsolute(repoPath)) throw new Error("Repository path must be absolute.");
    let cli = cliPath;
    async function entire(args, timeout) {
        cli ??= await locateEntire();
        return execute(cli, args, repoPath, timeout);
    }
    async function json(args, timeout) {
        const output = await entire(args, timeout);
        try { return JSON.parse(output); }
        catch { throw new Error(`Entire returned invalid JSON for ${args.join(" ")}.`); }
    }
    async function origin() {
        try { return { present: true, hosted: parseRemote(await execute("git", ["remote", "get-url", "origin"], repoPath)) }; }
        catch (error) {
            if (/No such remote ['"]origin['"]|fatal: not a git repository\b/i.test(error.message)) return { present: false, hosted: null };
            throw error;
        }
    }
    async function remote() { return (await origin()).hosted; }
    // `entire api` exits non-zero with a JSON {error} body on HTTP failures; surface that message.
    async function api(jurisdiction, path, timeout) {
        try { return await json(["api", "--jurisdiction", jurisdiction, path], timeout); }
        catch (error) {
            let body;
            try { body = JSON.parse(error.stdout); } catch { throw error; }
            if (typeof body?.error !== "string") throw error;
            const failure = new Error(body.error);
            failure.code = error.code;
            throw failure;
        }
    }
    async function hostedSessionRef(params) {
        const { id } = params;
        if (typeof id !== "string" || !sessionId.test(id)) throw new Error("Invalid hosted session reference.");
        let { repository, repositoryId, jurisdiction } = params;
        if (repository === undefined && repositoryId === undefined && jurisdiction === undefined) {
            const info = await json(["api", "--to", "core", "/api/v1/repos/{repo_id}"], 45000);
            repositoryId = info?.id;
            jurisdiction = info?.jurisdiction;
            const hosted = await remote();
            repository = hosted?.repo.split("/").at(-1);
        }
        if (!repositoryName.test(repository ?? "") || !entireId.test(repositoryId ?? "")) {
            throw new Error("Invalid hosted session reference.");
        }
        if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
        const hosted = await remote();
        if (!hosted) throw new Error("Hosted sessions require an entire:// origin.");
        return { id, repository, repositoryId, jurisdiction, path: `/api/v1/repos/${repositoryId}/sessions/${id}`,
            url: `https://entire.com/${hosted.project}/${repository}/session/${id}` };
    }
    async function projectState() {
        let cliAvailable = true;
        const [status, originInfo] = await Promise.all([
            json(["status", "--json"]).catch(error => {
                if (error.code !== "ENTIRE_NOT_FOUND") throw error;
                cliAvailable = false;
                return { enabled: false, error: error.message };
            }),
            origin(),
        ]);
        if (!status || typeof status.enabled !== "boolean") {
            throw new Error("Entire returned an unrecognized status.");
        }
        const hosted = originInfo.hosted;
        return {
            repoPath, status, cliAvailable, hosted: Boolean(hosted),
            hasOrigin: originInfo.present, platform: process.platform,
            project: hosted?.project, repository: hosted?.repo.split("/").at(-1),
        };
    }
    async function overview() {
        const state = await projectState();
        const checkpoints = state.status.enabled
            ? await json(["checkpoint", "explain", "--json", "--limit", "100", "--no-pager"], 90000) : [];
        if (!Array.isArray(checkpoints)) throw new Error("Entire returned an unrecognized checkpoint list.");
        return { ...state, checkpoints };
    }
    async function setupCloud() {
        async function loginStatus() {
            try {
                const auth = await json(["auth", "status", "--json"]);
                if (typeof auth?.logged_in !== "boolean") throw new Error("Unrecognized authentication status.");
                return { complete: auth.logged_in, detail: auth.logged_in ? "Signed in to Entire." : "Use entire login to sign in or create an account." };
            } catch (error) {
                return { complete: null, detail: `Could not verify sign-in: ${error.message}` };
            }
        }
        async function repositoryStatus() {
            try {
                const data = await json(["repo", "view", "--json"]);
                const match = typeof data?.repo === "string" && /^\/(gh|et)\/[^/\s]+\/[^/\s]+$/.exec(data.repo);
                if (!match) throw new Error("Unrecognized repository identity.");
                const kind = match[1] === "gh" ? "GitHub mirror" : "Entire-native repository";
                const statuses = typeof data.status === "string" && data.status ? [data.status]
                    : data.placements?.map(placement => placement.status);
                if (!statuses?.length || !statuses.every(status => typeof status === "string" && status)) {
                    throw new Error(`Readiness was not reported for ${data.repo}.`);
                }
                return { complete: true,
                    detail: `${kind} ${data.repo} is attached to this checkout (${[...new Set(statuses)].join(", ")}).` };
            } catch (error) {
                if (/not in a git repository|not a git repository/i.test(error.message)) {
                    return { complete: false, detail: "This folder is not a Git repository. Open a Git checkout, then recheck." };
                }
                if (/remote ["']origin["'] not found/i.test(error.message)) {
                    return { complete: false, detail: "This checkout has no origin. Set its origin, then recheck." };
                }
                if (/no repo matching .+ visible from your login/i.test(error.message)) {
                    return { complete: false, detail: "No matching repository is visible to this login. Check the account, or create or mirror the repository." };
                }
                return { complete: null, detail: `Could not verify the repository: ${error.message}` };
            }
        }
        const [login, hosting] = await Promise.all([loginStatus(), repositoryStatus()]);
        return { login, hosting };
    }
    async function setupProgress() {
        const state = await projectState();
        const check = (complete, detail) => ({ complete, detail });
        const copilot = state.status.enabled && Array.isArray(state.status.agents)
            && state.status.agents.some(name => typeof name === "string" && /\bcopilot\b/i.test(name));
        const checks = {
            install: check(state.cliAvailable, state.cliAvailable ? "CLI detected on this machine." : "Install the CLI to start."),
            sessions: check(state.status.enabled, state.status.enabled ? "Session tracking is enabled." : "Session tracking is not enabled."),
            agents: check(copilot, copilot ? "Copilot CLI hooks detected. New agent sessions use these hooks."
                : "Copilot CLI hooks are not installed. Connect them, then start a new agent session."),
            connect: check(state.hosted, state.hosted ? "Origin points to Entire." : "Origin is not connected to Entire."),
            publish: check(false, "Connect origin to Entire first."),
            trail: check(false, "Connect origin to Entire first."),
            "brain-install": check(false, "Install the CLI first."),
            "brain-setup": check(false, "Install the CLI and enable tracking first."),
            "brain-connect": check(false, "Set up the local Brain first."),
        };
        async function inspect(name, read) {
            try { checks[name] = await read(); }
            catch (error) { checks[name] = check(null, `Could not verify: ${error.message}`); }
        }
        const pending = [];
        if (state.cliAvailable) {
            pending.push((async () => {
                await inspect("brain-install", async () => {
                    const version = /^\s*brain\s+(\S+)/m.exec(await entire(["plugin", "list"], 30000))?.[1];
                    return check(Boolean(version), version ? `Brain plugin ${version} is installed for this user.`
                        : "The Brain plugin is not installed on this machine.");
                });
                if (checks["brain-install"].complete === false) {
                    checks["brain-setup"] = check(false, "Install the Brain plugin first.");
                    return;
                }
                if (!state.status.enabled) return;
                await inspect("brain-setup", async () => {
                    let data;
                    try { data = await json(["brain", "status", "--json"], 30000); }
                    catch (error) {
                        if (/unknown command ["']brain["']/i.test(error.message)) return check(false, "The Brain plugin is not installed.");
                        throw error;
                    }
                    if (!["current", "absent", "outdated", "unsupported"].includes(data?.brain?.manifest_state)) {
                        throw new Error("Entire returned an unrecognized Brain state.");
                    }
                    const hosted = data.hosted?.state;
                    if (data.brain.manifest_state !== "current") checks["brain-connect"] = check(false, "Set up the local Brain first.");
                    else if (data.hosted?.no_egress) checks["brain-connect"] = check(false, "Network egress is disabled for this Brain.");
                    else if (typeof hosted !== "string" || !hosted) checks["brain-connect"] = check(null, "Hosted Brain state was not reported.");
                    else checks["brain-connect"] = check(hosted !== "disconnected", hosted === "disconnected"
                        ? "Brain is local only. Connect it to sync with Entire." : `Hosted Brain: ${hosted.replace(/[_-]/g, " ")}.`);
                    return check(data.brain.manifest_state === "current",
                        data.brain.manifest_state === "current" ? "Local Brain is ready." : `Brain state: ${data.brain.manifest_state}.`);
                });
            })());
        }
        if (state.cliAvailable && state.status.enabled && state.hosted) {
            pending.push(inspect("publish", async () => {
                const output = await execute("git", ["status", "--porcelain=v2", "--branch", "--untracked-files=no"], repoPath);
                const upstream = /^# branch\.upstream (.+)$/m.exec(output)?.[1];
                const counts = /^# branch\.ab \+(\d+) -(\d+)$/m.exec(output);
                const complete = Boolean(upstream?.startsWith("origin/") && counts?.[1] === "0" && counts[2] === "0");
                return check(complete, complete ? "HEAD matches its origin tracking branch (last known push/fetch)."
                    : "Push this branch to origin. Its tracking branch is missing or differs from HEAD.");
            }));
            pending.push(inspect("trail", async () => {
                const data = await json(["trail", "list", "--project", state.project, "--repo",
                    `${state.project}/${state.repository}`, "--limit", "1", "--json"], 30000);
                if (!Array.isArray(data?.items)) throw new Error("Entire returned an unrecognized Trail list.");
                return check(data.items.length > 0, data.items.length ? "This repository has a Trail." : "No Trails found for this repository.");
            }));
        }
        await Promise.all(pending);
        return { overview: state, checks };
    }
    async function read(route, params = {}) {
        if (route === "setup-cloud") return setupCloud();
        if (route === "setup-progress") return setupProgress();
        if (route === "search") {
            const result = await json(searchArgs(params), 90000);
            if (!Array.isArray(result?.results) || !Number.isSafeInteger(result.total) || result.total < 0
                || result.results.some(hit => !hit || typeof hit.id !== "string" || typeof hit.type !== "string"
                    || typeof hit.repo !== "string"
                    || (hit.type === "checkpoint" && !checkpointId.test(hit.id))
                    || (hit.type === "commit" && !/^[0-9a-fA-F]{40}$/.test(hit.id))
                    || (hit.type === "session" && !sessionId.test(hit.id)))) {
                throw new Error("Entire returned unrecognized search results.");
            }
            return result;
        }
        if (route === "trail-activity" || route === "trail-assignees") {
            const { id, jurisdiction, pageToken } = params;
            if (!/^[1-9][0-9]*$/.test(id ?? "") || !Number.isSafeInteger(Number(id))) throw new Error("Invalid trail number.");
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
            if (pageToken !== undefined && (!pageToken || pageToken.length > 4096 || /[\u0000-\u001f\u007f]/.test(pageToken))) {
                throw new Error("Invalid page token.");
            }
            const hosted = await remote();
            if (!hosted) throw new Error("Trails require an entire:// origin.");
            if (route === "trail-assignees") {
                const result = await json(["api", "--jurisdiction", jurisdiction, "--method", "GET",
                    `/api/v1/${hosted.project}/trails/${id}`], 45000);
                if (result?.number !== Number(id) || !Array.isArray(result.assigneeProfiles)
                    || result.assigneeProfiles.some(person => !person || typeof person !== "object")) {
                    throw new Error("Entire returned unrecognized trail assignee profiles.");
                }
                return result.assigneeProfiles;
            }
            const query = new URLSearchParams({ per_page: "20" });
            if (pageToken) query.set("cursor", pageToken);
            const result = await json(["api", "--jurisdiction", jurisdiction, "--method", "GET",
                `/api/v1/${hosted.project}/trails/${id}/timeline?${query}`], 45000);
            if (!Array.isArray(result?.items) || result.items.some(item =>
                typeof item?.id !== "string" || typeof item.kind !== "string") ||
                (result.next_cursor != null && typeof result.next_cursor !== "string")) {
                throw new Error("Entire returned an unrecognized trail timeline.");
            }
            return { items: result.items, nextPageToken: result.next_cursor || undefined };
        }
        if (route === "change-memories") {
            const { id, repositoryId, jurisdiction } = params;
            if (!/^[1-9][0-9]*$/.test(id ?? "") || !Number.isSafeInteger(Number(id)) || !entireId.test(repositoryId ?? "")) {
                throw new Error("Invalid change reference.");
            }
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
            return readChangeMemories(async (path, body) => {
                const args = ["api", "--jurisdiction", jurisdiction, "--method", body ? "POST" : "GET", path];
                if (!body) return json(args, 45000);
                const directory = await mkdtemp(join(tmpdir(), "entire-memories-"));
                try {
                    const file = join(directory, "query.json");
                    await writeFile(file, JSON.stringify(body), { mode: 0o600 });
                    return await json([...args, "--input", file], 45000);
                } finally {
                    await rm(directory, { recursive: true });
                }
            }, repositoryId, id);
        }
        if (route === "change-mergeability") {
            const { id, repositoryId, jurisdiction } = params;
            if (!/^[1-9][0-9]*$/.test(id ?? "") || !entireId.test(repositoryId ?? "")) {
                throw new Error("Invalid change reference.");
            }
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
            const path = `/api/v1/repos/${repositoryId}/changes/${id}`;
            const [change, result] = await Promise.all([
                json(["api", "--jurisdiction", jurisdiction, "--method", "GET", path], 45000),
                json(["api", "--jurisdiction", jurisdiction, "--method", "GET", `${path}/mergeability`], 45000),
            ]);
            if (change?.status !== "open" || typeof change.ready_for_review !== "boolean") {
                throw new Error("Entire returned unrecognized change status.");
            }
            if (typeof result?.mergeable !== "boolean" || !Array.isArray(result.gates)) {
                throw new Error("Entire returned unrecognized merge readiness.");
            }
            return { ...result, ready_for_review: change.ready_for_review };
        }
        if (route === "change-agents") {
            const { id, repositoryId, jurisdiction } = params;
            if (!/^[1-9][0-9]*$/.test(id ?? "") || !entireId.test(repositoryId ?? "")) {
                throw new Error("Invalid change reference.");
            }
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
            // Same read Entire.com's trail detail proxies; `runs` keeps canceled runs in each agent's history.
            const change = await json(["api", "--jurisdiction", jurisdiction, "--method", "GET",
                `/api/v1/repos/${repositoryId}/changes/${id}?agent_history=runs`], 45000);
            if (typeof change?.status !== "string") throw new Error("Entire returned an unrecognized change.");
            return { status: change.status, agents: changeAgents(change.agents), monitors: changeMonitors(change.monitors) };
        }
        if (route === "hosted-sessions") {
            const query = new URLSearchParams({ scope: "all", limit: "30", includeFacets: "true" });
            for (const key of ["branch", "authorFacet", "agent", "model", "isReview", "cursor"]) {
                const value = params[key];
                if (value === undefined) continue;
                if (typeof value !== "string" || !value || value.length > (key === "cursor" ? 4096 : 512)
                    || /[\u0000-\u001f\u007f]/.test(value)
                    || (key === "isReview" && !["true", "false"].includes(value))) {
                    throw new Error("Invalid session filter or page cursor.");
                }
                query.set(key, value);
            }
            const hosted = await remote();
            if (!hosted) throw new Error("Hosted sessions require an entire:// origin.");
            const info = await json(["api", "--to", "core", "/api/v1/repos/{repo_id}"], 45000);
            if (!entireId.test(info?.id ?? "") || !/^[a-z][a-z0-9-]{0,31}$/.test(info?.jurisdiction ?? "")) {
                throw new Error("Entire returned an unrecognized session repository.");
            }
            const result = await json(["api", "--jurisdiction", info.jurisdiction,
                `/api/v1/repos/${info.id}/sessions?${query}`], 45000);
            if (!Array.isArray(result?.sessions) || (result.next_cursor != null && typeof result.next_cursor !== "string")) {
                throw new Error("Entire returned an unrecognized session page.");
            }
            if (result.app_has_access === false) throw new Error("Entire does not have access to this repository’s sessions.");
            const items = result.sessions.map(({ sessionId, displayName, customName, agent, model, checkpointCount,
                lastActivityAt, startedAt, firstCommitAuthorUsername, firstCommitAuthorAvatarUrl }) =>
                ({ sessionId, displayName, customName, agent, model, checkpointCount, lastActivityAt, startedAt,
                    firstCommitAuthorUsername, firstCommitAuthorAvatarUrl }));
            return { items, facets: result.facets, cursor: result.next_cursor || undefined, incomplete: result.history_complete === false,
                project: hosted.project, repository: hosted.repo.split("/").at(-1), repositoryId: info.id, jurisdiction: info.jurisdiction };
        }
        if (route === "hosted-session") {
            const ref = await hostedSessionRef(params);
            const result = await json(["api", "--jurisdiction", ref.jurisdiction, "--method", "GET", ref.path], 45000);
            if (result?.sessionId !== ref.id) throw new Error("Entire returned an unrecognized session.");
            const { displayName, agent, model, stepCount, checkpointCount, startedAt, lastActivityAt } = result;
            return { id: ref.id, displayName, agent, model, stepCount, checkpointCount, startedAt, lastActivityAt, url: ref.url };
        }
        if (route === "session-transcript") {
            const ref = await hostedSessionRef(params);
            const result = await api(ref.jurisdiction, `${ref.path}/transcript`, 90000);
            const base = { id: ref.id, url: ref.url, repository: ref.repository, repositoryId: ref.repositoryId, jurisdiction: ref.jurisdiction };
            if (result?.sessionId !== ref.id) throw new Error("Entire returned an unrecognized session transcript.");
            if (result.status === "pending" || result.status === "failed") return { ...base, status: result.status };
            if (!Array.isArray(result.sessions) || result.sessions.some(session => !Array.isArray(session?.messages))) {
                throw new Error("Entire returned an unrecognized session transcript.");
            }
            const session = result.session ?? {};
            const pick = (value, type) => (typeof value === type ? value : null);
            return {
                ...base,
                status: "complete",
                session: {
                    displayName: pick(session.displayName, "string"), customName: pick(session.customName, "string"),
                    agent: pick(session.agent, "string") ?? pick(result.sessions[0]?.agent, "string"),
                    model: pick(session.model, "string"), steps: pick(session.steps, "number"),
                    checkpointCount: pick(session.checkpointCount, "number"), createdAt: pick(session.createdAt, "string"),
                    authorUsername: pick(result.checkpoints?.[0]?.authorUsername, "string"),
                },
                messages: orderSessionMessages(result.sessions),
                checkpoints: (Array.isArray(result.checkpoints) ? result.checkpoints : [])
                    .filter(checkpoint => typeof checkpoint?.checkpointId === "string" && typeof checkpoint.timestamp === "string")
                    .map(({ checkpointId, commitSha, message, additions, deletions, filesChanged, timestamp }) =>
                        ({ checkpointId, commitSha, message, additions, deletions, filesChanged, timestamp })),
                tokenUsage: result.tokenUsage ?? null,
                parsingWarning: result.sessions.map(session => session.parsingWarning).find(warning => typeof warning === "string") ?? null,
            };
        }
        if (route === "session-subagents") {
            const ref = await hostedSessionRef(params);
            const { subagentId } = params;
            if (subagentId !== undefined) {
                if (typeof subagentId !== "string" || !subagentId || subagentId.length > 256 || subagentId === "." || subagentId === ".."
                    || /[\\/\u0000-\u001f\u007f]/.test(subagentId)) {
                    throw new Error("Invalid subagent reference.");
                }
                const result = await api(ref.jurisdiction, `${ref.path}/subagents/${encodeURIComponent(subagentId)}/transcript`, 90000);
                if (result?.summary?.subagentId !== subagentId || !Array.isArray(result.transcript?.messages)) {
                    throw new Error("Entire returned an unrecognized subagent transcript.");
                }
                const handbackMessages = Array.isArray(result.handbackMessages)
                    ? result.handbackMessages.filter(message => typeof message?.text === "string")
                        .map(({ kind, text, timestamp }) => ({ kind: String(kind ?? "message"), text, timestamp: timestamp ?? null }))
                    : [];
                return {
                    summary: subagentSummary(result.summary),
                    model: typeof result.model === "string" ? result.model : null,
                    agent: typeof result.transcript.agent === "string" ? result.transcript.agent : null,
                    messages: orderSessionMessages([result.transcript]),
                    parsingWarning: typeof result.transcript.parsingWarning === "string" ? result.transcript.parsingWarning : null,
                    handback: typeof result.handback?.text === "string" ? result.handback.text : null,
                    handbackMessages,
                    handbackIncomplete: result.handbackIncomplete === true,
                };
            }
            const subagents = new Map();
            const requested = new Set();
            let cursor;
            for (let page = 0; page < 50; page++) {
                const query = new URLSearchParams({ limit: "200" });
                if (cursor) query.set("cursor", cursor);
                const result = await api(ref.jurisdiction, `${ref.path}/subagents?${query}`, 45000);
                if (result?.sessionId !== ref.id || !Array.isArray(result.subagents)
                    || result.subagents.some(summary => typeof summary?.subagentId !== "string")
                    || (result.nextCursor != null && typeof result.nextCursor !== "string")) {
                    throw new Error("Entire returned an unrecognized subagent list.");
                }
                for (const summary of result.subagents) {
                    if (!subagents.has(summary.subagentId)) subagents.set(summary.subagentId, subagentSummary(summary));
                }
                if (!result.nextCursor) return { subagents: [...subagents.values()] };
                if (requested.has(result.nextCursor)) throw new Error("Entire repeated a subagent page cursor.");
                requested.add(result.nextCursor);
                cursor = result.nextCursor;
            }
            throw new Error("Entire's subagent list did not end within 50 pages.");
        }
        if (route === "local-session") {
            const { id } = params;
            if (typeof id !== "string" || !sessionId.test(id)) throw new Error("Invalid session ID.");
            const result = await json(["session", "info", id, "--json"], 45000);
            if (result?.session_id !== id) throw new Error("Entire returned unrecognized session info.");
            return result;
        }
        if (route === "finding-discussion") {
            const { id, repositoryId, discussionId, jurisdiction } = params;
            if (!/^[1-9][0-9]*$/.test(id ?? "") || !entireId.test(repositoryId ?? "") || !entireId.test(discussionId ?? "")) {
                throw new Error("Invalid finding discussion reference.");
            }
            if (!/^[a-z][a-z0-9-]{0,31}$/.test(jurisdiction ?? "")) throw new Error("Invalid Entire jurisdiction.");
            const path = `/api/v1/repos/${repositoryId}/changes/${id}/discussions/${discussionId}`;
            const result = await json(["api", "--jurisdiction", jurisdiction, "--method", "GET", path], 45000);
            if (result?.discussion?.id !== discussionId || !Array.isArray(result.messages)) {
                throw new Error("Entire returned an unrecognized finding discussion.");
            }
            const finding = result.discussion.review_comment;
            const statusNote = finding?.status_reason ? {
                author: finding.status_actor_identity?.display_name || finding.status_actor_display_name,
                body: finding.status_reason,
                created_at: finding.status_changed_at,
                status: finding.status,
            } : null;
            return { messages: result.messages, statusNote };
        }
        if (route === "overview") return overview();
        if (route === "sessions") {
            const sessions = await json(["session", "list", "--json"]);
            if (!Array.isArray(sessions)) throw new Error("Entire returned an unrecognized session list.");
            return sessions;
        }
        if (route === "checkpoint") {
            const commit = /^[0-9a-fA-F]{40}$/.test(params.id ?? "");
            if (!commit && !checkpointId.test(params.id ?? "")) throw new Error("Invalid checkpoint ID.");
            const args = ["checkpoint", "explain", commit ? "--commit" : "--checkpoint", params.id, "--no-pager"];
            const [metadata, text] = await Promise.all([json([...args, "--json"], 45000), entire(args, 45000)]);
            return { metadata, text };
        }
        if (route === "brain") return json(["brain", "status", "--json"]);
        if (route === "brain-command") return readBrainCommand(entire, params.command, params.input);
        if (["trails", "trail", "change-trail", "change-activity", "change-sessions", "change-findings", "finding-status-page"].includes(route)) {
            const hosted = await remote();
            if (!hosted) throw new Error("Trails require an entire:// origin.");
            const page = params.pageToken;
            if (page !== undefined && (!page || page.length > 4096 || /[\u0000-\u001f\u007f]/.test(page))) {
                throw new Error("Invalid page token.");
            }
            const paging = ["--limit", "20", ...(page ? [`--page-token=${page}`] : [])];
            if (route === "trails") {
                const status = params.status ?? "open";
                if (!["open", "closed", "all"].includes(status)) throw new Error("Invalid trail status.");
                return json(["trail", "list", "--project", hosted.project, "--repo", hosted.repo,
                    ...(status === "all" ? [] : ["--status", status]), "--json", ...paging], 45000);
            }
            if (!positiveNumber.test(params.id ?? "") || !Number.isSafeInteger(Number(params.id))) throw new Error("Invalid trail number.");
            const args = ["--project", hosted.project, "--json"];
            if (route === "trail") {
                const detail = await json(["trail", "show", params.id, ...args], 45000);
                if (detail?.number !== Number(params.id)) throw new Error("Entire returned an unrecognized trail.");
                return { detail, repository: hosted.repo.split("/").at(-1) };
            }
            if (!repositoryName.test(params.repository ?? "")) throw new Error("Invalid change repository.");
            if (route === "change-trail") {
                const detail = await json(["trail", "show", `${params.repository}/${params.id}`, ...args], 45000);
                if (!Number.isSafeInteger(detail?.number) || detail.number < 1 || !Array.isArray(detail.changes)
                    || !detail.changes.some(change => change.repository === params.repository && change.number === Number(params.id))) {
                    throw new Error("Entire returned an unrecognized change trail.");
                }
                return { detail, repository: hosted.repo.split("/").at(-1) };
            }
            if (route === "change-sessions") {
                const result = await json(["trail", "sessions", `${params.repository}/${params.id}`, ...args], 45000);
                if (!Array.isArray(result?.sessions)) throw new Error("Entire returned an unrecognized trail session list.");
                return {
                    items: result.sessions.map(({ sessionId, displayName, agent, model, stepCount }) => ({ sessionId, displayName, agent, model, stepCount })),
                    incomplete: result.history_complete === false || Boolean(result.next_cursor),
                };
            }
            if (route === "change-findings" || route === "finding-status-page") {
                const statusOnly = route === "finding-status-page";
                const filter = statusOnly ? "all" : params.status ?? "open";
                if (!["open", "resolved", "stale", "dismissed", "all"].includes(filter)) throw new Error("Invalid findings filter.");
                const status = filter === "all" ? "any" : filter === "stale" ? "open" : filter;
                const freshness = filter === "open" ? "current" : filter === "stale" ? "stale" : "any";
                const result = await json(["trail", "finding", "list", `${params.repository}/${params.id}`, ...args,
                    "--status", status, "--freshness", freshness, "--limit", "20",
                    ...(filter === "all" || filter === "dismissed" ? ["--include-dismissed"] : []),
                    ...(page ? [`--cursor=${page}`] : [])], 45000);
                if (!Array.isArray(result?.findings) || (result.has_more && !result.next_cursor)) {
                    throw new Error("Entire returned an unrecognized findings page.");
                }
                const items = statusOnly ? result.findings.map(({ id, status, staleOutcome }) => ({ id, status, staleOutcome })) : result.findings;
                return { items, nextPageToken: result.has_more ? result.next_cursor : undefined };
            }
            return json(["trail", "timeline", `${params.repository}/${params.id}`, ...args, ...paging], 45000);
        }
        throw new Error("Unknown request.");
    }
    return { read, overview };
}
