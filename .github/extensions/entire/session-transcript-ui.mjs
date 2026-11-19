import { renderMarkdown } from "./markdown.mjs";
import { createLoader } from "./loader.mjs";
import {
    editDiffLines, formatToolInput, formatToolResult, groupIntoTurns, hasDisplayableResult, hasEditDiff, hasToolCallDetail,
    indexSubagents, launchKey, launchResultHandback, nestedSubagents, subagentLaunchArguments, tagWrappedPrompt,
    toolCallFailed, toolCallSummary, toolCategory, turnDuration, withSynthesizedLaunches,
} from "./session-transcript.mjs";

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const count = (n, term) => `${n} ${term}${n === 1 ? "" : "s"}`;
const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
};
const button = (text, fn, cls) => {
    const element = node("button", text, cls);
    element.type = "button";
    element.addEventListener("click", fn);
    return element;
};
const chevron = () => {
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    icon.setAttribute("viewBox", "0 0 16 16");
    icon.setAttribute("aria-hidden", "true");
    icon.setAttribute("class", "transcript-chevron");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", "M4 6l4 4 4-4");
    icon.append(path);
    return icon;
};
function formatTime(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}
function markdown(text, cls = "transcript-markdown") {
    const element = node("div", null, cls);
    element.innerHTML = renderMarkdown(text);
    return element;
}
function codeBlock(label, text) {
    const block = node("div", null, "transcript-block");
    block.append(node("div", label, "transcript-block-label"), node("pre", text));
    return block;
}
function disclosure(title, build, open = false) {
    const details = node("details", null, "transcript-disclosure");
    const summary = node("summary", title);
    details.append(summary);
    let built = false;
    const fill = () => {
        if (built || !details.open) return;
        built = true;
        details.append(build());
    };
    details.addEventListener("toggle", fill);
    details.open = open;
    fill();
    return details;
}
function agentInitial(agent) {
    return (agent || "A").trim()[0]?.toUpperCase() || "A";
}

function editDiff(toolCall) {
    const block = node("div", null, "transcript-block transcript-diff");
    const path = toolCall.input.file_path;
    if (typeof path === "string") block.append(node("div", path.split("/").pop() || path, "transcript-block-label"));
    const pre = node("pre");
    for (const [sign, text] of editDiffLines(toolCall)) {
        const line = node("span", sign === "@" ? text : `${sign}${text}`, sign === "@" ? "diff-hunk" : sign === "-" ? "diff-del" : "diff-add");
        pre.append(line, "\n");
    }
    block.append(pre);
    return block;
}

function toolCallDetail(toolCall) {
    const detail = node("div", null, "transcript-tool-detail");
    const isEdit = hasEditDiff(toolCall);
    detail.append(isEdit ? editDiff(toolCall) : codeBlock("Arguments", formatToolInput(toolCall.input)));
    if (hasDisplayableResult(toolCall) && (!isEdit || toolCall.result.error)) {
        detail.append(codeBlock("Result", formatToolResult(toolCall)));
    }
    if (toolCall.result?.imageCount) detail.append(node("p", `${count(toolCall.result.imageCount, "image")} not shown.`, "muted"));
    for (const operation of toolCall.operations ?? []) {
        const block = node("div", null, "transcript-block");
        const label = node("div", operation.name, "transcript-block-label");
        if (toolCallFailed(operation)) label.append(" ", node("span", "Failed", "transcript-failed"));
        block.append(label, node("pre", formatToolInput(operation.input)));
        if (hasDisplayableResult(operation)) block.append(node("pre", formatToolResult(operation), "transcript-operation-result"));
        detail.append(block);
    }
    return detail;
}

function handbackSection(transcript) {
    const section = node("div", null, "transcript-handback");
    let report = transcript.handback;
    let earlier = transcript.handbackMessages;
    let later = [];
    if (report) {
        const index = earlier.findLastIndex(message => message.text.trim() === report.trim());
        if (index >= 0) {
            later = earlier.slice(index + 1);
            earlier = earlier.slice(0, index);
        }
    } else if (earlier.length) {
        report = earlier.at(-1).text;
        earlier = earlier.slice(0, -1);
    }
    if (!report) return null;
    const label = message => (message.kind === "final_answer" ? "Report" : "Message to parent");
    if (earlier.length) {
        section.append(disclosure(`${count(earlier.length, "earlier message")} to the parent`, () => {
            const list = node("div", null, "transcript-tool-detail");
            for (const message of earlier) list.append(codeBlock(label(message), message.text));
            return list;
        }));
    }
    section.append(codeBlock(transcript.handback ? "Handback" : "Latest message to parent", report));
    for (const message of later) section.append(codeBlock(label(message), message.text));
    if (transcript.handbackIncomplete) {
        section.append(node("p", "The parent transcript could not be read in full, so a later report may be missing.", "muted"));
    }
    return section;
}

function subagentPanel(toolCall, summary, ctx) {
    const panel = node("div", null, "transcript-tool-detail transcript-subagent");
    const launch = subagentLaunchArguments(toolCall);
    if (Object.keys(launch).length) panel.append(codeBlock("Arguments", formatToolInput(launch)));
    const region = node("div", null, "transcript-subagent-body");
    panel.append(region);
    if (toolCall.result?.type === "error" || toolCall.result?.error) panel.append(codeBlock("Result", formatToolResult(toolCall)));
    const key = launchKey(summary);
    const nested = nestedSubagents(ctx.subagents, key);
    const load = async () => {
        region.replaceChildren(createLoader("Loading subagent transcript"));
        try {
            const transcript = await ctx.get("session-subagents", { ...ctx.ref, subagentId: summary.subagentId });
            if (!ctx.alive()) return;
            region.replaceChildren();
            const meta = [summary.agent, transcript.model && transcript.model !== ctx.model ? transcript.model : null,
                summary.checkpointCount != null ? count(summary.checkpointCount, "checkpoint") : null].filter(Boolean);
            if (meta.length) region.append(node("div", meta.join(" · "), "muted"));
            if (transcript.parsingWarning) region.append(node("div", transcript.parsingWarning, "notice"));
            const messages = withSynthesizedLaunches(transcript.messages, nested);
            if (messages.length) {
                region.append(renderTimeline(messages, [], { ...ctx, model: transcript.model ?? ctx.model }, transcript.agent || summary.agent));
            } else region.append(node("p", "This subagent recorded no messages.", "muted"));
            const handback = handbackSection(transcript);
            if (handback) region.append(handback);
        } catch (error) {
            if (!ctx.alive()) return;
            region.replaceChildren(node("p", `Transcript unavailable: ${error.message}`, "muted"),
                button("Retry", load, "transcript-retry"));
            if (nested.length) region.append(renderTimeline(withSynthesizedLaunches([], nested), [], ctx, summary.agent));
            const handback = launchResultHandback(toolCall);
            if (handback) region.append(codeBlock("Handback", handback));
        }
    };
    load();
    return panel;
}

function toolCallRow(toolCall, ctx) {
    const row = node("div", null, "transcript-tool");
    row.dataset.category = toolCategory(toolCall);
    const toggle = node("button", null, "transcript-tool-toggle");
    toggle.type = "button";
    const name = node("span", toolCall.name, "transcript-tool-name");
    const summary = node("span", toolCallSummary(toolCall) ?? "", "transcript-tool-summary");
    toggle.append(name, summary);
    if (toolCallFailed(toolCall)) toggle.append(node("span", "Failed", "transcript-failed"));
    toggle.append(chevron());
    row.append(toggle);
    if (toolCall.result?.imageCount && !hasToolCallDetail(toolCall)) row.append(node("div", `${count(toolCall.result.imageCount, "image")} not shown.`, "muted"));
    let detail;
    let subagent;
    const hasDetail = () => Boolean(subagent) || hasToolCallDetail(toolCall);
    const sync = () => {
        toggle.disabled = !hasDetail();
        if (hasDetail()) toggle.setAttribute("aria-expanded", String(Boolean(detail && !detail.hidden)));
        else toggle.removeAttribute("aria-expanded");
    };
    const setExpanded = expanded => {
        if (!hasDetail()) return;
        if (expanded && !detail) {
            detail = subagent ? subagentPanel(toolCall, subagent, ctx) : toolCallDetail(toolCall);
            row.append(detail);
        }
        if (detail) detail.hidden = !expanded;
        sync();
    };
    toggle.addEventListener("click", () => setExpanded(!(detail && !detail.hidden)));
    const markSubagent = summaryValue => {
        subagent = summaryValue;
        name.textContent = "Subagent";
        row.dataset.category = "Subagent";
        if (summaryValue.taskDescription) summary.textContent = summaryValue.taskDescription;
        if (detail) { detail.remove(); detail = undefined; }
        sync();
    };
    ctx.rows.set(toolCall.id, { markSubagent, setExpanded, isSubagent: () => Boolean(subagent) });
    const known = ctx.subagents.get(toolCall.id);
    if (known) markSubagent(known);
    sync();
    return row;
}

function userRow(message, turn) {
    const row = node("div", null, "transcript-row transcript-user");
    row.append(node("span", "U", "transcript-avatar transcript-avatar-user"));
    const card = node("div", null, "transcript-prompt");
    const content = message.content.trim();
    const skill = message.skillInvocation;
    if (skill?.collapseTarget === "user_message") {
        card.append(disclosure(skill.label ?? `/skill:${skill.skillName}`, () => markdown(content), skill.defaultCollapsed === false));
    } else {
        const wrapped = tagWrappedPrompt(content);
        if (wrapped) card.append(disclosure("Additional context", () => markdown(wrapped.context)));
        const shown = wrapped ? wrapped.remainingContent : content;
        if (shown) card.append(markdown(shown));
    }
    if (message.imageCount) card.append(node("div", `${count(message.imageCount, "image")} not shown.`, "muted"));
    for (const tag of message.runtimeTags ?? []) {
        const block = node("div", null, "transcript-block");
        block.append(node("div", tag.tag, "transcript-block-label"), tag.content ? markdown(tag.content) : node("span", "No content", "muted"));
        card.append(block);
    }
    const meta = [formatTime(message.timestamp), turnDuration(turn)].filter(Boolean);
    if (meta.length) card.append(node("div", meta.join(" · "), "muted transcript-meta"));
    row.append(card);
    return row;
}

function assistantRow(message, agent, ctx) {
    const row = node("div", null, "transcript-row transcript-assistant");
    const avatar = node("span", agentInitial(agent), "transcript-avatar");
    avatar.title = agent || "Agent";
    row.append(avatar);
    const body = node("div", null, "transcript-reply");
    const content = message.content.trim();
    if (content) body.append(markdown(content));
    if (message.imageCount) body.append(node("div", `${count(message.imageCount, "image")} not shown.`, "muted"));
    if (message.toolCalls?.length) {
        const list = node("div", null, "transcript-tools");
        for (const toolCall of message.toolCalls) list.append(toolCallRow(toolCall, ctx));
        body.append(list);
    }
    row.append(body);
    return row;
}

function checkpointRow(checkpoint) {
    const row = node("div", null, "transcript-row transcript-checkpoint");
    row.append(node("span", "◆", "transcript-avatar transcript-avatar-checkpoint"));
    const card = node("div", null, "transcript-checkpoint-card");
    card.append(node("strong", (checkpoint.message || "Checkpoint").split("\n")[0]));
    const stats = [checkpoint.checkpointId,
        Number.isFinite(checkpoint.additions) ? `+${checkpoint.additions}` : null,
        Number.isFinite(checkpoint.deletions) ? `−${checkpoint.deletions}` : null,
        Number.isFinite(checkpoint.filesChanged) ? count(checkpoint.filesChanged, "file") : null,
        formatTime(checkpoint.timestamp)].filter(Boolean);
    card.append(node("div", stats.join(" · "), "muted"));
    row.append(card);
    return row;
}

function renderTimeline(messages, checkpoints, ctx, agent) {
    const timeline = node("div", null, "transcript-timeline");
    for (const item of groupIntoTurns(messages, checkpoints)) {
        if (item.kind === "checkpoint") {
            timeline.append(checkpointRow(item.checkpoint));
            continue;
        }
        const turn = node("section", null, "transcript-turn");
        if (item.userMessage) turn.append(userRow(item.userMessage, item));
        for (const message of item.assistantMessages) {
            if (message.content.trim() || message.toolCalls?.length || message.imageCount) turn.append(assistantRow(message, agent, ctx));
        }
        for (const checkpoint of item.checkpoints) turn.append(checkpointRow(checkpoint));
        if (turn.childElementCount) timeline.append(turn);
    }
    return timeline;
}

/**
 * Render a hosted session transcript: prompts, Markdown replies, collapsible
 * tool calls and captured subagents, whose transcripts load when expanded.
 * Returns a function that stops pending reads from updating the view.
 */
export function renderSessionTranscript(target, data, { get }) {
    let alive = true;
    const agent = data.session?.agent ?? null;
    const ctx = {
        get, alive: () => alive, rows: new Map(), subagents: new Map(), model: data.session?.model ?? null,
        ref: { id: data.id, repository: data.repository, repositoryId: data.repositoryId, jurisdiction: data.jurisdiction },
    };
    const root = node("div", null, "transcript");
    const meta = [agent, data.session?.model, data.session?.steps != null ? count(data.session.steps, "step") : null,
        data.session?.checkpointCount != null ? count(data.session.checkpointCount, "checkpoint") : null,
        formatTime(data.session?.createdAt)].filter(Boolean);
    const header = node("div", null, "transcript-header");
    if (meta.length) header.append(node("div", meta.join(" · "), "muted"));
    const link = node("a", "Open session in Entire");
    link.href = data.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    header.append(link);
    root.append(header);
    if (data.status !== "complete") {
        root.append(node("div", data.status === "pending"
            ? "Entire is still preparing this session's transcript. Refresh in a moment."
            : "Entire could not build this session's transcript.", "notice"));
        target.append(root);
        return () => { alive = false; };
    }
    if (data.parsingWarning) root.append(node("div", data.parsingWarning, "notice"));
    const toolbar = node("div", null, "transcript-toolbar");
    const toolCount = data.messages.reduce((sum, message) => sum + (message.toolCalls?.length ?? 0), 0);
    const prompts = data.messages.filter(message => message.role === "user").length;
    toolbar.append(node("span", [count(prompts, "prompt"), count(toolCount, "tool call")].join(" · "), "muted"));
    const subagentStatus = node("span", "Loading subagents…", "muted transcript-subagent-status");
    toolbar.append(subagentStatus);
    let expandedAll = false;
    const expandAll = button("Expand tool calls", () => {
        expandedAll = !expandedAll;
        expandAll.textContent = expandedAll ? "Collapse tool calls" : "Expand tool calls";
        // Bulk expansion never starts subagent transcript reads.
        for (const row of ctx.rows.values()) if (!row.isSubagent()) row.setExpanded(expandedAll);
    }, "transcript-expand");
    if (toolCount) toolbar.append(expandAll);
    root.append(toolbar);
    if (!data.messages.length && !data.checkpoints.length) root.append(node("div", "This session has no transcript messages.", "notice"));
    root.append(renderTimeline(data.messages, data.checkpoints, ctx, agent));
    const orphans = node("div", null, "transcript-orphans");
    root.append(orphans);
    target.append(root);

    const loadSubagents = async () => {
        subagentStatus.replaceChildren("Loading subagents…");
        try {
            const { subagents } = await get("session-subagents", ctx.ref);
            if (!alive) return;
            for (const [key, summary] of indexSubagents(subagents)) ctx.subagents.set(key, summary);
            for (const [key, summary] of ctx.subagents) ctx.rows.get(key)?.markSubagent(summary);
            subagentStatus.textContent = subagents.length ? count(subagents.length, "subagent") : "";
            // Root subagents whose launching call the transcript does not show stay reachable.
            const missing = nestedSubagents(ctx.subagents, null).filter(summary => !ctx.rows.has(launchKey(summary)));
            if (missing.length) {
                orphans.append(node("h3", "Other subagents"), renderTimeline(withSynthesizedLaunches([], missing), [], ctx, agent));
            }
        } catch (error) {
            if (!alive) return;
            subagentStatus.replaceChildren(`Subagents couldn’t be loaded: ${error.message} `, button("Retry", loadSubagents, "transcript-retry"));
        }
    };
    loadSubagents();
    return () => { alive = false; };
}

const localFields = [
    ["Session ID", "session_id"], ["Agent", "agent"], ["Model", "model"], ["Status", "status"], ["Kind", "kind"], ["Branch", "branch"],
    ["Worktree", "worktree_path"], ["Started", "started_at", formatTime], ["Last active", "last_active", formatTime],
    ["Ended", "ended_at", formatTime], ["Turns", "turns"], ["Pending turns", "pending_turns"], ["Last checkpoint", "last_checkpoint_id"],
];

/** Render `entire session info <id> --json` metadata for a local session. */
export function renderLocalSession(target, info) {
    const root = node("div", null, "transcript");
    if (info.last_prompt) {
        const prompt = node("div", null, "transcript-prompt");
        prompt.append(node("div", "Last prompt", "transcript-block-label"), markdown(info.last_prompt));
        root.append(prompt);
    }
    const list = node("dl", null, "transcript-local");
    for (const [label, key, format = value => value] of localFields) {
        const value = info[key];
        if (value == null || value === "") continue;
        list.append(node("dt", label), node("dd", String(format(value) ?? value)));
    }
    const tokens = info.tokens;
    if (tokens && typeof tokens === "object") {
        const parts = ["input", "output", "cache_read", "cache_write"].filter(key => Number.isFinite(tokens[key]))
            .map(key => `${key.replace("_", " ")} ${tokens[key].toLocaleString()}`);
        if (Number.isFinite(tokens.total)) list.append(node("dt", "Tokens"), node("dd", [tokens.total.toLocaleString(), ...parts].join(" · ")));
    }
    const files = Array.isArray(info.files_touched) ? info.files_touched.filter(file => typeof file === "string") : [];
    root.append(list);
    if (files.length) root.append(disclosure(`${count(files.length, "file")} touched`, () => node("pre", files.join("\n"))));
    target.append(root);
}
