import { createLoader } from "./loader.mjs";
import { timelineAvatar } from "./timeline.mjs";

const dateLabel = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" });
const catalog = [
    ["branch", "Branch"],
    ["authorFacet", "Author", "authors"],
    ["agent", "Agent", "agents"],
    ["model", "Model", "models"],
    ["isReview", "Reviewer"],
];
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

function agentStyle(agent) {
    if (/claude/i.test(agent)) return "claude";
    if (/copilot/i.test(agent)) return "copilot";
    if (/codex/i.test(agent)) return "codex";
    return "default";
}

function modelLabel(model) {
    const claude = /^claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?(?:-\d{8})?$/i.exec(model ?? "");
    if (claude) return `${claude[1][0].toUpperCase()}${claude[1].slice(1)} ${[claude[2], claude[3]].filter(Boolean).join(".")}`;
    return model?.replace(/^gpt-/i, "GPT-");
}

function sessionRow(session, open) {
    const row = button(null, open, "session-row");
    const author = session.firstCommitAuthorUsername;
    const avatar = node("span", author?.[0]?.toUpperCase() || "?", "session-avatar");
    avatar.title = author || "Unknown author";
    avatar.setAttribute("aria-label", avatar.title);
    const src = timelineAvatar(session.firstCommitAuthorAvatarUrl);
    if (src) {
        const image = node("img");
        image.alt = "";
        image.src = src;
        image.loading = "lazy";
        image.referrerPolicy = "no-referrer";
        image.addEventListener("error", () => image.remove(), { once: true });
        avatar.append(image);
    }
    const title = node("span", session.customName || session.displayName || "Untitled session", "session-title");
    const agent = node("span", /^copilot(?: cli)?$/i.test(session.agent ?? "") ? "Copilot" : session.agent || "Unknown agent", "session-agent");
    agent.dataset.agent = agentStyle(session.agent);
    const model = node("span", modelLabel(session.model), "session-model");
    const checkpoints = node("span", Number.isInteger(session.checkpointCount) ? count(session.checkpointCount, "checkpoint") : "", "session-checkpoints");
    row.append(avatar, title, agent, model, checkpoints);
    return row;
}

export function renderSessions(target, { get, filters, openSession, openLocal }) {
    const view = node("section", null, "session-list");
    const toolbar = node("div", null, "session-toolbar");
    const title = node("h2", "All sessions");
    const chips = node("div", null, "session-chips");
    const menu = node("details", null, "session-filters");
    const trigger = node("summary");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("aria-hidden", "true");
    const lines = document.createElementNS(svg.namespaceURI, "path");
    lines.setAttribute("d", "M2 4h12M4.5 8h7M7 12h2");
    lines.setAttribute("stroke", "currentColor");
    lines.setAttribute("stroke-linecap", "round");
    svg.append(lines);
    trigger.append(svg);
    trigger.title = "Filter sessions";
    trigger.setAttribute("aria-label", trigger.title);
    const form = node("form");
    menu.append(trigger, form);
    toolbar.append(title, menu);
    const results = node("div");
    const status = node("div", null, "session-status muted");
    status.setAttribute("role", "status");
    const more = button("Load more", () => load(cursor));
    more.hidden = true;
    const footer = node("div", null, "session-footer");
    footer.append(more, button("Local sessions", openLocal));
    view.append(toolbar, chips, results, status, footer);
    target.replaceChildren(view);

    let request, cursor, facetOptions;
    const groups = new Map(), seen = new Set();
    const selected = key => filters[key] ?? "";
    function updateFilters() {
        const fields = catalog.map(([key, label, facet]) => {
            const field = node("label", label);
            const control = node(key === "branch" ? "input" : "select");
            control.name = key;
            if (key === "branch") {
                control.placeholder = "Any branch";
                control.maxLength = 512;
            } else {
                const choices = key === "isReview"
                    ? [{ value: "true", label: "Review sessions" }, { value: "false", label: "Non-review sessions" }]
                    : Array.isArray(facetOptions?.[facet]) ? facetOptions[facet] : [];
                const options = new Map([["", "Any"], ...choices.flatMap(option => {
                    if (typeof option === "string" && option) return [[option, key === "model" ? modelLabel(option) : option]];
                    if (typeof option?.value === "string" && option.value) return [[option.value, option.label || option.value]];
                    return [];
                })]);
                if (selected(key) && !options.has(selected(key))) options.set(selected(key), selected(key));
                for (const [value, text] of options) {
                    const option = node("option", text);
                    option.value = value;
                    control.append(option);
                }
            }
            control.value = selected(key);
            field.append(control);
            return field;
        });
        const apply = node("button", "Apply filters");
        apply.type = "submit";
        form.replaceChildren(...fields, apply);
        chips.replaceChildren();
        for (const [key, label] of catalog.filter(([key]) => selected(key))) {
            const control = form.elements.namedItem(key);
            const value = control.selectedOptions?.[0]?.textContent || selected(key);
            const chip = button(`${label}: ${value} ×`, () => {
                delete filters[key];
                updateFilters();
                load();
            });
            chip.setAttribute("aria-label", `Remove ${label} filter: ${value}`);
            chips.append(chip);
        }
    }
    form.addEventListener("submit", event => {
        event.preventDefault();
        for (const key of Object.keys(filters)) delete filters[key];
        for (const [key, value] of new FormData(form)) if (value.trim()) filters[key] = value.trim();
        menu.open = false;
        trigger.focus();
        updateFilters();
        load();
    });
    menu.addEventListener("keydown", event => {
        if (event.key === "Escape" && menu.open) { menu.open = false; trigger.focus(); }
    });

    function append(page) {
        for (const session of page.items) {
            if (!session?.sessionId || seen.has(session.sessionId)) continue;
            seen.add(session.sessionId);
            const time = Date.parse(session.lastActivityAt || session.startedAt);
            const day = Number.isFinite(time) ? new Date(time).toISOString().slice(0, 10) : "";
            if (!groups.has(day)) {
                const section = node("section");
                const heading = node("div", null, "session-day");
                const total = node("span");
                heading.append(node("h3", day ? dateLabel.format(new Date(time)) : "Date unavailable"), total);
                section.append(heading);
                const after = [...groups.keys()].filter(key => key < day).sort().at(-1);
                results.insertBefore(section, groups.get(after)?.section ?? null);
                groups.set(day, { section, total, size: 0 });
            }
            const group = groups.get(day);
            group.section.append(sessionRow(session, () => openSession({
                id: session.sessionId, repository: page.repository, repositoryId: page.repositoryId, jurisdiction: page.jurisdiction,
            })));
            group.total.textContent = count(++group.size, "session");
        }
    }

    async function load(token) {
        request?.abort();
        const current = request = new AbortController();
        more.hidden = true;
        status.replaceChildren(createLoader(token ? "Loading more sessions" : "Loading sessions"));
        if (!token) {
            seen.clear();
            groups.clear();
            results.replaceChildren();
            cursor = undefined;
        }
        try {
            const page = await get("hosted-sessions", { ...filters, ...(token ? { cursor: token } : {}) }, { signal: current.signal });
            if (current.signal.aborted) return;
            if (token && page.cursor === token) throw new Error("Entire returned the same page cursor.");
            append(page);
            if (!token && page.facets && !menu.open) {
                facetOptions ??= page.facets;
                updateFilters();
            } else if (page.facets) {
                facetOptions ??= page.facets;
            }
            cursor = page.cursor;
            more.hidden = !cursor;
            status.textContent = page.incomplete ? "Entire is still syncing session history."
                : seen.size || cursor ? "" : Object.keys(filters).length ? "No sessions match these filters." : "No hosted sessions yet.";
        } catch (error) {
            if (current.signal.aborted) return;
            status.replaceChildren(node("p", error.message, "error"), button("Retry", () => load(token)));
        }
    }
    menu.addEventListener("toggle", () => { if (!menu.open) updateFilters(); });
    updateFilters();
    load();
    return () => request?.abort();
}
