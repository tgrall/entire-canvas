import { createLoader } from "./loader.mjs";

const node = (tag, text, cls) => {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
};

function resultIcon(type) {
    const tab = type === "session" ? "sessions" : type === "trail" ? "trails"
        : type === "checkpoint" || type === "commit" ? "checkpoints" : null;
    if (!tab) return null;
    const icon = document.querySelector(`nav button[data-tab="${tab}"] svg`)?.cloneNode(true);
    if (icon) icon.setAttribute("class", "search-result-icon");
    return icon;
}

export function renderSearch(target, { get, state, openCheckpoint, openSession }) {
    let disposed = false, generation = 0;
    const view = node("section", null, "search-view");
    const form = node("form", null, "search-form");
    const fields = {};
    for (const [key, label, placeholder] of [
        ["q", "Search query", "Search Entire; author:, date:, branch: supported"],
        ["author", "author:", "Any author"],
        ["date", "date:", ""],
        ["branch", "branch:", "Any branch"],
    ]) {
        const field = node("label", label);
        const input = node(key === "date" ? "select" : "input");
        input.name = key;
        if (key === "date") {
            for (const [value, text] of [["", "Any date"], ["week", "Past week"], ["month", "Past month"]]) {
                const option = node("option", text);
                option.value = value;
                input.append(option);
            }
        } else {
            input.type = key === "q" ? "search" : "text";
            input.placeholder = placeholder;
            input.maxLength = key === "q" ? 2000 : 512;
            input.required = key === "q";
        }
        input.value = state[key] || "";
        input.addEventListener("input", () => { state[key] = input.value; });
        fields[key] = input;
        field.append(input);
        form.append(field);
    }
    const submit = node("button", "Search");
    submit.type = "submit";
    form.append(submit);
    const toolbar = node("div", null, "search-toolbar");
    const summary = node("div", null, "muted");
    summary.setAttribute("role", "status");
    const send = node("button", "Send to Copilot");
    send.type = "button";
    send.disabled = true;
    const feedback = node("div");
    feedback.setAttribute("role", "status");
    const results = node("div");
    toolbar.append(summary, send);
    view.append(node("h2", "Search"), form, toolbar, feedback, results);
    target.replaceChildren(view);

    function render(page) {
        results.replaceChildren();
        const hits = page.results;
        summary.textContent = `Showing ${hits.length} of ${page.total} results`;
        send.disabled = !hits.length;
        send.title = `Queue the top ${Math.min(hits.length, 5)} result IDs for investigation`;
        if (!hits.length) results.append(node("div", "No results match this search.", "notice"));
        for (const hit of hits) {
            const row = node("div", null, "row search-result");
            const open = node("button", null, "row-main");
            open.type = "button";
            const title = node("span", null, "search-result-title");
            const icon = resultIcon(hit.type);
            if (icon) title.append(icon);
            title.append(node("strong", hit.title || hit.id));
            open.append(title, node("span",
                [hit.type, hit.id, hit.repo, hit.author, hit.date, hit.branch].filter(Boolean).join(" · "), "muted"));
            if (hit.snippet) open.append(node("p", hit.snippet, "search-snippet"));
            if (hit.type === "session") open.addEventListener("click", () => openSession(hit.id));
            else if (["checkpoint", "commit"].includes(hit.type)) open.addEventListener("click", () => openCheckpoint(hit.id));
            else {
                open.disabled = true;
                open.append(node("span", `Detail is not supported for ${hit.type} results.`, "muted"));
            }
            row.append(open);
            results.append(row);
        }
    }
    if (state.page) render(state.page);
    else summary.textContent = "Search checkpoints, commits, and sessions. Send to Copilot queues up to five top result IDs.";

    form.addEventListener("submit", async event => {
        event.preventDefault();
        const current = ++generation;
        const params = Object.fromEntries(Object.entries(fields).map(([key, input]) => [key, input.value.trim()]));
        state.page = undefined;
        send.disabled = true;
        feedback.replaceChildren();
        results.replaceChildren(createLoader("Searching Entire"));
        summary.textContent = "Searching…";
        try {
            const page = await get("search", params);
            if (disposed || generation !== current) return;
            state.page = page;
            render(page);
        } catch (error) {
            if (disposed || generation !== current) return;
            results.replaceChildren(node("div", error.message, "error"));
            summary.textContent = "Search failed. Submit again to retry.";
        }
    });
    send.addEventListener("click", async () => {
        const current = generation;
        send.disabled = true;
        feedback.className = "";
        feedback.textContent = "Queuing investigation…";
        try {
            const result = await get("send-search", { revision: state.page.revision },
                { method: "POST", headers: { "X-Entire-Canvas-Action": "send-search" } });
            if (disposed || generation !== current) return;
            feedback.textContent = `Queued ${result.count} result IDs for Copilot investigation.`;
        } catch (error) {
            if (disposed || generation !== current) return;
            feedback.className = "error";
            feedback.textContent = error.message;
        }
    });
    return () => { disposed = true; };
}
