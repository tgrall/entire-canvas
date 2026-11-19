// DOM-free transcript helpers modelled on entire.io's SessionTimelineView,
// sessionTimelineAdapter and toolCallHelpers.

const CATEGORY_LABELS = {
    fileEdits: "File edits", bash: "Bash", read: "Read", skills: "Skills", entire: "Entire", other: "Other",
};
const RUNTIME_TAGS = new Set(["command-message", "command-name", "command-args", "local-command-caveat", "system-reminder"]);
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = value => (typeof value === "string" ? value : "");

function normalizeResult(result) {
    if (!isObject(result)) return undefined;
    const { type, file, matchCount, output, error, answers, images } = result;
    return {
        type: typeof type === "string" ? type : "text",
        ...(isObject(file) && typeof file.filePath === "string" ? {
            file: { filePath: file.filePath, ...(Number.isFinite(file.numLines) ? { numLines: file.numLines } : {}) },
        } : {}),
        ...(Number.isFinite(matchCount) ? { matchCount } : {}),
        ...(typeof output === "string" ? { output } : {}),
        ...(typeof error === "string" ? { error } : {}),
        ...(isObject(answers) ? { answers } : {}),
        ...(Array.isArray(images) && images.length ? { imageCount: images.length } : {}),
    };
}

export function normalizeToolCall(toolCall, depth = 0) {
    if (!isObject(toolCall) || typeof toolCall.id !== "string" || typeof toolCall.name !== "string") return null;
    const result = normalizeResult(toolCall.result);
    const operations = depth < 4 && Array.isArray(toolCall.operations)
        ? toolCall.operations.map(operation => normalizeToolCall(operation, depth + 1)).filter(Boolean) : [];
    return {
        id: toolCall.id,
        name: toolCall.name,
        input: isObject(toolCall.input) ? toolCall.input : {},
        timestamp: text(toolCall.timestamp),
        ...(result ? { result } : {}),
        ...(operations.length ? { operations } : {}),
        ...(Array.isArray(toolCall.categories) ? { categories: toolCall.categories.filter(key => typeof key === "string") } : {}),
        ...(isObject(toolCall.skillInvocation) && typeof toolCall.skillInvocation.skillName === "string"
            ? { skillInvocation: { skillName: toolCall.skillInvocation.skillName } } : {}),
    };
}

/** Keep only the transcript fields the canvas renders; images are counted, not shipped. */
export function normalizeMessage(message) {
    if (!isObject(message) || typeof message.id !== "string" || !["user", "assistant"].includes(message.role)) return null;
    const toolCalls = Array.isArray(message.toolCalls) ? message.toolCalls.map(call => normalizeToolCall(call)).filter(Boolean) : [];
    const runtimeTags = Array.isArray(message.runtimeTags)
        ? message.runtimeTags.filter(tag => isObject(tag) && RUNTIME_TAGS.has(tag.tag)).map(tag => ({ tag: tag.tag, content: text(tag.content) }))
        : [];
    const skill = message.skillInvocation;
    return {
        id: message.id,
        role: message.role,
        content: text(message.content),
        timestamp: text(message.timestamp),
        ...(toolCalls.length ? { toolCalls } : {}),
        ...(runtimeTags.length ? { runtimeTags } : {}),
        ...(Array.isArray(message.images) && message.images.length ? { imageCount: message.images.length } : {}),
        ...(isObject(skill) && typeof skill.skillName === "string" ? { skillInvocation: {
            skillName: skill.skillName,
            ...(typeof skill.label === "string" ? { label: skill.label } : {}),
            ...(typeof skill.collapseTarget === "string" ? { collapseTarget: skill.collapseTarget } : {}),
            ...(typeof skill.defaultCollapsed === "boolean" ? { defaultCollapsed: skill.defaultCollapsed } : {}),
        } } : {}),
    };
}

const time = value => {
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? 0 : ms;
};

/** Merge a transcript's sessions, deduplicating by message ID, oldest first. */
export function orderSessionMessages(sessions) {
    const seen = new Set();
    const messages = [];
    for (const session of sessions) {
        for (const raw of session?.messages ?? []) {
            const message = normalizeMessage(raw);
            if (!message || seen.has(message.id)) continue;
            seen.add(message.id);
            messages.push(message);
        }
    }
    return messages.sort((a, b) => time(a.timestamp) - time(b.timestamp));
}

/** Group messages and checkpoints into turns: a user prompt followed by the agent's replies. */
export function groupIntoTurns(messages, checkpoints = []) {
    const items = [
        ...messages.map(message => ({ kind: "message", message, at: time(message.timestamp) })),
        ...checkpoints.map(checkpoint => ({ kind: "checkpoint", checkpoint, at: time(checkpoint.timestamp) })),
    ].sort((a, b) => a.at - b.at);
    const out = [];
    let turn = null;
    let turnNumber = 0;
    const start = userMessage => {
        if (turn) out.push(turn);
        turn = { kind: "turn", turnNumber: ++turnNumber, userMessage, assistantMessages: [], checkpoints: [] };
    };
    for (const item of items) {
        if (item.kind === "checkpoint") {
            if (turn) turn.checkpoints.push(item.checkpoint);
            else out.push(item);
            continue;
        }
        if (item.message.role === "user") start(item.message);
        else {
            if (!turn) start(null);
            turn.assistantMessages.push(item.message);
        }
    }
    if (turn) out.push(turn);
    return out;
}

export function turnDuration(turn) {
    const last = turn.assistantMessages.at(-1);
    if (!turn.userMessage || !last) return null;
    const ms = time(last.timestamp) - time(turn.userMessage.timestamp);
    if (!(ms > 0)) return null;
    const seconds = Math.round(ms / 1000);
    if (seconds < 60) return `${seconds}s`;
    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
    return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function toolCategories(toolCall) {
    const labels = (toolCall.categories ?? []).flatMap(key => (Object.hasOwn(CATEGORY_LABELS, key) ? [CATEGORY_LABELS[key]] : []));
    return labels.length ? labels : ["Other"];
}

export function toolCategory(toolCall) {
    return toolCategories(toolCall).find(category => category !== "Entire") ?? "Other";
}

const isErrorResult = result => result?.type === "error" || Boolean(result?.error);

export function toolCallFailed(toolCall) {
    return isErrorResult(toolCall.result) || Boolean(toolCall.operations?.some(operation => isErrorResult(operation.result)));
}

function shellCommand(input) {
    for (const key of ["command", "cmd", "CommandLine"]) if (typeof input[key] === "string") return input[key];
    return null;
}

const baseName = path => path.split("/").pop() || null;

export function toolCallSummary(toolCall) {
    const [first, ...rest] = toolCall.operations ?? [];
    if (first) {
        const summary = toolCallSummary(first) ?? first.name;
        return rest.length ? `${summary} (+${rest.length})` : summary;
    }
    const { name, input } = toolCall;
    const categories = toolCategories(toolCall);
    if (categories.includes("Skills")) {
        for (const key of ["skill", "name"]) if (typeof input[key] === "string") return input[key];
        return toolCall.skillInvocation?.skillName ?? null;
    }
    if (categories.includes("File edits")) {
        const path = input.file_path ?? input.path ?? input.TargetFile;
        return typeof path === "string" ? baseName(path) : null;
    }
    if (categories.includes("Bash")) return shellCommand(input)?.slice(0, 60) ?? null;
    if (name === "Grep" || name === "Glob") return typeof input.pattern === "string" ? input.pattern : null;
    if (categories.includes("Read")) {
        const path = input.file_path ?? input.path ?? input.AbsolutePath;
        if (typeof path === "string") return baseName(path);
        return typeof input.pattern === "string" ? input.pattern : null;
    }
    if (name === "WebSearch") return typeof input.query === "string" ? input.query : null;
    if (name === "WebFetch") return typeof input.url === "string" ? input.url : null;
    if (name === "spawn_agent") return typeof input.task_name === "string" ? input.task_name : null;
    for (const key of ["toolSummary", "description"]) if (typeof input[key] === "string" && input[key]) return input[key];
    return null;
}

export function hasDisplayableResult(toolCall) {
    const { result } = toolCall;
    if (!result) return false;
    return Boolean(result.error || result.file || result.matchCount !== undefined || result.output?.trim());
}

export function hasEditDiff(toolCall) {
    const { old_string: before, new_string: after } = toolCall.input;
    return toolCall.name === "Edit" && typeof before === "string" && typeof after === "string" && (before.length > 0 || after.length > 0);
}

export function hasToolCallDetail(toolCall) {
    return hasEditDiff(toolCall) || Object.keys(toolCall.input).length > 0 || hasDisplayableResult(toolCall) || Boolean(toolCall.operations?.length);
}

export function formatToolInput(input) {
    return Object.entries(input)
        .map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value, null, 2)}`)
        .join("\n");
}

export function formatToolResult(toolCall) {
    const { result } = toolCall;
    if (!result) return "";
    if (result.error) return result.error;
    if (result.file) return `${result.file.filePath}${result.file.numLines ? ` (${result.file.numLines} lines)` : ""}`;
    if (result.matchCount !== undefined) return `Found ${result.matchCount} match${result.matchCount !== 1 ? "es" : ""}`;
    if (result.output?.trim()) return result.output;
    return JSON.stringify(result, null, 2);
}

function splitDiffLines(value) {
    if (value === "") return [];
    const lines = value.split(/\r?\n/);
    if (lines.at(-1) === "") lines.pop();
    return lines;
}

/** Lines of a minimal unified diff for an Edit call, as [sign, text] pairs. */
export function editDiffLines(toolCall) {
    const before = splitDiffLines(toolCall.input.old_string);
    const after = splitDiffLines(toolCall.input.new_string);
    return [
        ["@", `@@ -${before.length ? 1 : 0},${before.length} +${after.length ? 1 : 0},${after.length} @@`],
        ...before.map(line => ["-", line]),
        ...after.map(line => ["+", line]),
    ];
}

function matchingTagEnd(content, tagName, openingTagEnd) {
    const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`<(/?)${escaped}(?:\\s+(?:"[^"]*"|'[^']*'|[^'"<>])*)?\\s*/?>`, "g");
    pattern.lastIndex = openingTagEnd;
    let depth = 1;
    for (let match = pattern.exec(content); match; match = pattern.exec(content)) {
        if (match[1]) {
            if (--depth === 0) return match.index + match[0].length;
        } else if (!/\/\s*>$/.test(match[0])) depth++;
    }
    return null;
}

/** Split leading tag-wrapped context (pasted content, IDE context) from the prompt the user typed. */
export function tagWrappedPrompt(content) {
    if (!content) return null;
    let found = false;
    let contextEnd = 0;
    let next = 0;
    while (next < content.length) {
        const candidate = content.slice(next);
        const opening = candidate.match(/^<([A-Za-z_][A-Za-z0-9_.:-]*)(?:\s+(?:"[^"]*"|'[^']*'|[^'"<>])*)?\s*>/);
        if (!opening || /\/\s*>$/.test(opening[0])) break;
        const end = matchingTagEnd(candidate, opening[1], opening[0].length);
        if (end === null) break;
        found = true;
        contextEnd = next + end;
        next = contextEnd + (content.slice(contextEnd).match(/^\s*/)?.[0].length ?? 0);
    }
    if (!found) return null;
    const remaining = content.slice(contextEnd).replace(/^(?:[\t ]*\r?\n)+/, "");
    return { context: content.slice(0, contextEnd), remainingContent: remaining.trim() ? remaining : null };
}

/** A captured subagent's key: the tool call that launched it, or its own ID. */
export function launchKey(summary) {
    return summary.toolUseId ?? summary.subagentId;
}

export function indexSubagents(subagents) {
    return new Map(subagents.map(summary => [launchKey(summary), summary]));
}

/** Captured subagents launched by `parentKey`, or by the session itself when null. */
export function nestedSubagents(index, parentKey) {
    return [...index.values()].filter(summary => summary.parentToolUseId === parentKey && launchKey(summary) !== parentKey);
}

/** Add launch rows for subagents whose launching call the transcript does not show. */
export function withSynthesizedLaunches(messages, subagents) {
    const ids = new Set(messages.flatMap(message => (message.toolCalls ?? []).map(call => call.id)));
    const synthesized = subagents.filter(summary => !ids.has(launchKey(summary))).map(summary => ({
        id: `subagent-launch:${summary.subagentId}`,
        role: "assistant",
        content: "",
        timestamp: summary.startedAt,
        toolCalls: [{ id: launchKey(summary), name: "Agent", input: { description: summary.taskDescription || "Subagent" }, timestamp: summary.startedAt }],
    }));
    if (!synthesized.length) return messages;
    return [...messages, ...synthesized].sort((a, b) => time(a.timestamp) - time(b.timestamp));
}

/** Codex records an encrypted spawn message as REDACTED; say so rather than imply Entire withheld it. */
export function subagentLaunchArguments(toolCall) {
    if (toolCall.name === "spawn_agent" && toolCall.input.message === "REDACTED") {
        return { ...toolCall.input, message: "(encrypted by Codex, not recorded)" };
    }
    return toolCall.input;
}

/** A synchronous Task returns the subagent's report as its result; async acknowledgements are not reports. */
export function launchResultHandback(toolCall) {
    if (toolCall.name === "spawn_agent" || isErrorResult(toolCall.result)) return null;
    const output = toolCall.result?.output?.trim();
    if (!output || output.startsWith("Async agent launched")) return null;
    return output;
}
