import { createLoader } from "./loader.mjs";
import { renderMarkdown } from "./markdown.mjs";
import { entireExternalLink, entireRepositoryUrl } from "./external-link.mjs";
import { renderSetup } from "./setup-ui.mjs";

const node = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
};
const button = (text, run) => {
    const el = node("button", text);
    el.type = "button";
    el.addEventListener("click", run);
    return el;
};
const label = text => String(text).replace(/[_-]/g, " ").replace(/^\w/, c => c.toUpperCase());
const date = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "Not recorded";

function renderValue(value, depth = 0) {
    if (value == null) return node("span", "Not recorded", "muted");
    if (typeof value !== "object") {
        const el = node("div", null, "brain-text");
        if (typeof value === "string") el.innerHTML = renderMarkdown(value);
        else el.textContent = String(value);
        return el;
    }
    if (depth > 6) return node("pre", JSON.stringify(value, null, 2));
    if (Array.isArray(value)) {
        if (!value.length) return node("p", "None", "muted");
        const list = node("div", null, "brain-records");
        for (const item of value) {
            const entry = node("article", null, "brain-record");
            entry.append(renderValue(item, depth + 1));
            list.append(entry);
        }
        return list;
    }
    const fields = node("dl", null, "brain-fields");
    for (const [key, item] of Object.entries(value)) {
        const content = node("dd");
        content.append(renderValue(item, depth + 1));
        fields.append(node("dt", label(key)), content);
    }
    return fields;
}

function summary(data) {
    const section = node("section", null, "brain-summary");
    const metrics = node("div", null, "brain-metrics");
    for (const [name, value] of [
        ["Memories", data.facts?.facts], ["Indexed documents", data.retrieval?.docs_records],
        ["Conversation exchanges", data.retrieval?.conversation?.exchanges],
    ]) {
        const card = node("div");
        card.append(node("strong", value == null ? "Not recorded" : Number(value).toLocaleString()), node("span", name, "muted"));
        metrics.append(card);
    }
    section.append(node("h3", data.repo?.key || "Repository brain"), metrics);
    const description = node("p", null, "brain-health");
    description.textContent = [
        data.brain?.manifest_state ? `Brain data: ${label(data.brain.manifest_state)}` : "Brain data state not recorded",
        data.retrieval?.freshness?.severity ? `Freshness: ${label(data.retrieval.freshness.severity)}` : "Freshness not recorded",
        data.hosted?.state ? `Hosted sync: ${label(data.hosted.state)}` : "Hosted sync state not recorded",
    ].join(" · ");
    section.append(description, node("p", `Last generated: ${date(data.brain?.generated_at)}`, "muted"));
    if (data.live) section.append(node("p", `Branch: ${data.live.branch || "Not recorded"}${typeof data.live.dirty === "boolean" ? data.live.dirty ? " · Uncommitted changes" : " · Clean working tree" : ""}`));
    if (data.onboarding?.daemon) section.append(node("p", `Background updates: ${data.onboarding.daemon.running ? "Running" : "Not running"}`));
    if (data.sources) {
        const sources = node("div", null, "brain-sources");
        for (const [source, available] of Object.entries(data.sources)) {
            sources.append(node("span", `${label(source)}: ${available ? "Available" : "Not indexed"}`));
        }
        section.append(sources);
    }
    for (const [axis, detail] of Object.entries(data.retrieval?.freshness?.axes || {})) {
        section.append(node("p", `${label(axis)}: ${detail.detail || detail.state}`, "muted"));
    }
    if (data.integrity === "not_checked") section.append(node("p", "Integrity has not been audited by this status check.", "muted"));
    const raw = node("details");
    raw.append(node("summary", "Technical status"), node("pre", JSON.stringify(data, null, 2)));
    section.append(raw);
    return section;
}

const commands = [
    ["overview", "Project overview", "Summarize the project, structure, and recent decisions."],
    ["brief", "Task brief", "Gather relevant context for a task."],
    ["query", "Search", "Search the brain using BM25 lexical ranking."],
    ["get", "Get item", "Fetch a Brain item by ID."],
    ["multi-get", "Get multiple items", "Fetch up to 50 IDs, separated by whitespace."],
];

export function renderBrain(target, { get, overview }) {
    let disposed = false, controller, stopSetup;
    const view = node("section", null, "brain-view");
    const heading = node("div", null, "brain-heading");
    heading.append(node("h2", "Brain"));
    const external = entireExternalLink(entireRepositoryUrl(overview.project, overview.repository), "Open repository on Entire.com");
    if (external) heading.append(external);
    const info = node("div");
    info.append(createLoader("Loading Brain summary"));
    const tools = node("div", null, "brain-tools");
    const feedback = node("div");
    feedback.setAttribute("role", "status");
    const launch = button("View the brain", () => action("brain-view", launch, "Starting visualization"));
    const stop = button("Stop visualization", () => action("brain-stop", stop, "Stopping visualization"));
    stop.hidden = true;
    const dash = button("Open dashboard in terminal", () => action("brain-dash", dash, "Opening dashboard terminal"));
    tools.append(launch, stop, dash);
    const form = node("form", null, "brain-form");
    const field = node("label", "Command");
    const command = node("select");
    for (const [value, text] of commands) {
        const option = node("option", text);
        option.value = value;
        command.append(option);
    }
    field.append(command);
    const description = node("p", commands[0][2], "muted");
    const inputLabel = node("label", "Task, search text, or item IDs");
    const input = node("textarea");
    input.rows = 3;
    input.maxLength = 8000;
    inputLabel.append(input);
    inputLabel.hidden = true;
    const submit = node("button", "Run overview");
    submit.type = "submit";
    const output = node("section", null, "brain-output");
    output.setAttribute("aria-live", "polite");
    command.addEventListener("change", () => {
        const selected = commands.find(([value]) => value === command.value);
        description.textContent = selected[2];
        submit.textContent = `Run ${selected[0]}`;
        inputLabel.hidden = command.value === "overview";
        input.required = !inputLabel.hidden;
        input.placeholder = command.value === "get" ? "fact:..." : command.value === "multi-get" ? "fact:... doc:..." : "Describe what you need";
    });
    form.append(field, description, inputLabel, submit);
    const explore = node("h3", "Explore the brain");
    view.append(heading, info, tools, feedback, explore, form, output);
    target.replaceChildren(view);
    async function post(route, data) {
        const response = await fetch(new URL(route, location.href), {
            method: "POST",
            headers: { "X-Entire-Canvas-Action": route, "Content-Type": "application/json" },
            body: JSON.stringify(data || {}),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Brain request failed (${response.status}).`);
        return result;
    }
    function updateViewer(state) {
        stop.hidden = !state.running && !state.starting;
        if (state.error) feedback.replaceChildren(node("p", state.error, "error"));
    }
    async function action(route, control, text) {
        control.disabled = true;
        if (route !== "brain-dash") { launch.disabled = true; stop.disabled = true; }
        feedback.replaceChildren(createLoader(text));
        try {
            const result = await post(route);
            if (disposed) return;
            if (route !== "brain-dash") updateViewer(result);
            feedback.replaceChildren(node("p", route === "brain-dash" ? "Dashboard opened in a separate terminal. Exit it with q or Ctrl+C."
                : route === "brain-stop" ? "Visualization stopped." : "Visualization opened in the embedded browser."));
        } catch (error) {
            if (!disposed) {
                feedback.replaceChildren(node("p", error.message, "error"));
                await viewerState();
            }
        } finally {
            if (!disposed) { control.disabled = false; launch.disabled = false; stop.disabled = false; }
        }
    }
    async function viewerState() {
        try {
            const state = await get("brain-viewer");
            if (!disposed) updateViewer(state);
        } catch (error) {
            if (!disposed) feedback.replaceChildren(node("p", error.message, "error"));
        }
    }
    form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        controller?.abort();
        controller = new AbortController();
        output.replaceChildren(createLoader(`Running ${command.value}`));
        try {
            const response = await fetch(new URL("brain-run", location.href), {
                method: "POST", signal: controller.signal,
                headers: { "Content-Type": "application/json", "X-Entire-Canvas-Action": "brain-run" },
                body: JSON.stringify({ command: command.value, input: input.value }),
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || `Brain command failed (${response.status}).`);
            if (disposed) return;
            output.replaceChildren();
            if (result.warning) output.append(node("p", result.warning, "error"));
            output.append(renderValue(result.data));
        } catch (error) {
            if (!disposed && error.name !== "AbortError") output.replaceChildren(node("p", error.message, "error"));
        } finally { if (!disposed) submit.disabled = false; }
    });
    function connectPanel(data) {
        const panel = node("details", null, "brain-setup");
        const status = node("p");
        status.setAttribute("role", "status");
        const run = button("Run in terminal", async () => {
            if (run.disabled) return;
            run.disabled = true;
            status.className = "";
            status.textContent = "Opening terminal...";
            try {
                await get("setup-terminal", { action: "brain-connect" }, {
                    method: "POST", headers: { "X-Entire-Canvas-Action": "setup-terminal" },
                });
                if (!disposed) status.textContent = "Command sent to the terminal. Finish connecting there.";
            } catch (error) {
                if (!disposed) {
                    status.className = "error";
                    status.textContent = error.message;
                }
            } finally {
                if (!disposed) run.disabled = false;
            }
        });
        run.disabled = Boolean(data.hosted?.no_egress);
        panel.open = false;
        panel.append(node("summary", "Connect Brain to Entire"),
            node("p", data.hosted?.no_egress ? "Network egress is disabled for this Brain."
                : "Brain is local only. Connect it to sync with Entire."),
            node("pre", "entire brain connect", "setup-commands"), run, status);
        return panel;
    }
    async function loadSummary() {
        stopSetup?.();
        stopSetup = undefined;
        info.replaceChildren(createLoader("Loading Brain summary"));
        const ready = value => { for (const element of [tools, explore, form, output]) element.hidden = !value; };
        try {
            const data = await get("brain");
            if (disposed) return;
            if (data.brain?.manifest_state === "absent") {
                ready(false);
                stopSetup = renderSetup(info, { overview, get, section: "brain", onDone: loadSummary });
            } else {
                ready(true);
                info.replaceChildren(summary(data));
                if (data.brain?.manifest_state === "current" && data.hosted?.state === "disconnected") {
                    info.append(connectPanel(data));
                }
            }
        } catch (error) {
            if (disposed) return;
            if (/unknown command ["']brain["']/i.test(error.message)) {
                ready(false);
                stopSetup = renderSetup(info, { overview, get, section: "brain", error: error.message, onDone: loadSummary });
            } else info.replaceChildren(node("p", error.message, "error"), button("Retry", loadSummary));
        }
    }
    loadSummary();
    viewerState();
    const polling = setInterval(viewerState, 5000);
    return () => { disposed = true; stopSetup?.(); controller?.abort(); clearInterval(polling); };
}
