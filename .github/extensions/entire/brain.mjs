import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";

export function brainArgs(command, input = "") {
    if (!["overview", "brief", "query", "get", "multi-get"].includes(command)) throw new Error("Unsupported Brain command.");
    if (typeof input !== "string" || input.length > 8000 || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(input)) {
        throw new Error("Invalid Brain input.");
    }
    const text = input.trim();
    if (command === "overview") return ["brain", command, "--json"];
    if (!text) throw new Error("Enter a task, search text, or item ID.");
    if (["get", "multi-get"].includes(command)) {
        const ids = text.split(/\s+/);
        if (ids.length > 50 || (command === "get" && ids.length !== 1) ||
            ids.some(id => !/^(?:fact|review|history|conversation|conversation-session|doc|pattern|theme):[^\s]+$/.test(id))) {
            throw new Error("Enter valid Brain item IDs (at most 50, separated by whitespace).");
        }
        return ["brain", command, "--json", "--", ...ids];
    }
    return ["brain", command, "--json", "--", text];
}

export async function readBrainCommand(entire, command, input) {
    const args = brainArgs(command, input);
    let output;
    try {
        output = await entire(args, 120000);
    } catch (error) {
        if (!["get", "multi-get"].includes(command) || error.code !== 1 || !error.stdout) throw error;
        const result = JSON.parse(error.stdout);
        if (!Array.isArray(result.missing) || !result.missing.length) throw error;
        return { data: result, warning: `Not found: ${result.missing.join(", ")}` };
    }
    try { return { data: JSON.parse(output) }; }
    catch { throw new Error("Entire returned invalid Brain JSON."); }
}

export const shellQuote = value => `'${value.replace(/'/g, "'\\''")}'`;

export function createBrainViewer(repoPath, locate, launch = spawn, check = fetch) {
    let child, url, starting, stopping, lastError;
    const running = () => child && child.exitCode === null && child.signalCode === null;
    const state = () => ({ running: Boolean(running() && url), starting: Boolean(starting), url, error: lastError });
    async function stop() {
        if (stopping) return stopping;
        stopping = (async () => {
            const proc = child;
            if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
                const exited = once(proc, "exit");
                proc.kill("SIGTERM");
                const timeout = setTimeout(() => {
                    if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
                }, 2000);
                try { await exited; } finally { clearTimeout(timeout); }
            }
            if (child === proc) { child = undefined; url = undefined; }
        })().finally(() => { stopping = undefined; });
        return stopping;
    }
    async function start() {
        if (stopping) await stopping;
        if (starting) return starting;
        if (running() && url) return state();
        starting = (async () => {
            lastError = undefined;
            const cli = await locate();
            child = launch(cli, ["brain", "viz", "--no-open", "--port", "0"], {
                cwd: repoPath, stdio: ["ignore", "pipe", "pipe"],
                env: { ...process.env, NO_COLOR: "1", GIT_TERMINAL_PROMPT: "0" },
            });
            let output = "", candidate, failure;
            const proc = child;
            const capture = data => {
                output = (output + data.toString()).slice(-16000);
                const match = /http:\/\/127\.0\.0\.1:\d+(?:\/[^\s]*)?/.exec(output);
                if (match) candidate = match[0];
            };
            proc.stdout.on("data", capture);
            proc.stderr.on("data", capture);
            proc.on("error", error => { failure = error; lastError = error.message; });
            proc.on("exit", (code, signal) => {
                if (child !== proc) return;
                url = undefined;
                if (!stopping) lastError = `Brain visualization stopped (${signal || code}). ${output.trim()}`;
            });
            try {
                const deadline = Date.now() + 20000;
                while (Date.now() < deadline) {
                    if (failure) throw failure;
                    if (!running()) throw new Error(output.trim() || "Brain visualization exited before it was ready.");
                    if (candidate) {
                        try {
                            const response = await check(candidate, { signal: AbortSignal.timeout(1000), redirect: "error" });
                            await response.body?.cancel();
                            if (response.ok && running()) { url = candidate; return { ...state(), starting: false }; }
                        } catch (error) {
                            if (Date.now() >= deadline) throw error;
                        }
                    }
                    await delay(100);
                }
                throw new Error(`Brain visualization did not become ready. ${output.trim()}`);
            } catch (error) {
                lastError = error.message;
                await stop();
                throw error;
            }
        })().finally(() => { starting = undefined; });
        return starting;
    }
    return {
        state, start,
        stop: async () => {
            if (starting) await starting.catch(() => {});
            await stop();
            lastError = undefined;
            return state();
        },
        kill: () => { if (running()) child.kill("SIGTERM"); },
    };
}
