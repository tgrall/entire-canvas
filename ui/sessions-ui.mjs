import { createLoader } from "./loader.mjs";
import { timelineAvatar } from "./timeline.mjs";
import { filterPopover, filterRow } from "./filter-ui.mjs";
import { entireExternalLink, entireRepositoryUrl } from "./external-link.mjs";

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

function sessionRow(session, open, page) {
    const row = node("div", null, "session-row");
    const main = button(null, open, "session-row-main");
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
    main.append(avatar, title, agent, model, checkpoints);
    row.append(main);
    const link = entireExternalLink(
        entireRepositoryUrl(page.project, page.repository, `/session/${session.sessionId}`),
        "Open session on Entire.com",
    );
    if (link) row.append(link);
    return row;
}

export function renderSessions(target, { get, filters, openSession, openLocal }) {
    const view = node("section", null, "session-list");
    const toolbar = node("div", null, "session-toolbar");
    const title = node("h2", "All sessions");
    const chips = node("div", null, "session-chips");
    const menu = filterPopover("Filter sessions", renderFilterMenu);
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
    function optionsFor(key, facet) {
        const choices = key === "isReview"
            ? [{ value: "true", label: "Review sessions" }, { value: "false", label: "Non-review sessions" }]
            : Array.isArray(facetOptions?.[facet]) ? facetOptions[facet] : [];
        const options = new Map([["", "Any"], ...choices.flatMap(option => {
            if (typeof option === "string" && option) return [[option, key === "model" ? modelLabel(option) : option]];
            if (typeof option?.value === "string" && option.value) return [[option.value, option.label || option.value]];
            return [];
        })]);
        if (selected(key) && !options.has(selected(key))) options.set(selected(key), selected(key));
        return options;
    }
    function setFilter(key, value) {
        if (value === selected(key)) return;
        if (value) filters[key] = value;
        else delete filters[key];
        updateChips();
        load();
    }
    function renderFilterMenu(panel, close, position) {
        const categories = () => {
            panel.setAttribute("aria-label", "Filter sessions");
            panel.replaceChildren(...catalog.map(([key, label, facet]) =>
                filterRow(label, () => showField(key, label, facet), { next: true })));
            if (Object.keys(filters).length) {
                panel.append(node("hr"), filterRow("Clear all filters", () => {
                    close();
                    for (const key of Object.keys(filters)) delete filters[key];
                    updateChips();
                    load();
                }));
            }
        };
        function showField(key, label, facet) {
            panel.setAttribute("aria-label", `Filter sessions by ${label.toLowerCase()}`);
            const back = filterRow(`← ${label}`, () => {
                categories();
                position();
                panel.children[catalog.findIndex(([id]) => id === key)].focus();
            });
            panel.replaceChildren(back, node("hr"));
            const choose = value => {
                close();
                setFilter(key, value);
            };
            if (key === "branch") {
                const form = node("form", null, "filter-text-form");
                const field = node("label", "Branch name");
                const input = node("input");
                input.placeholder = "Any branch";
                input.maxLength = 512;
                input.value = selected(key);
                field.append(input);
                const apply = node("button", "Apply branch");
                apply.type = "submit";
                form.append(field, apply);
                form.addEventListener("submit", event => {
                    event.preventDefault();
                    choose(input.value.trim());
                });
                panel.append(form);
                position();
                input.focus();
            } else {
                for (const [value, text] of optionsFor(key, facet)) {
                    panel.append(filterRow(text, () => choose(value), { checked: value === selected(key) }));
                }
                position();
                back.focus();
            }
        }
        categories();
    }
    function updateChips() {
        chips.replaceChildren();
        for (const [key, label, facet] of catalog.filter(([key]) => selected(key))) {
            const value = optionsFor(key, facet).get(selected(key));
            const chip = button(`${label}: ${value} ×`, () => {
                setFilter(key, "");
                menu.firstElementChild.focus();
            });
            chip.setAttribute("aria-label", `Remove ${label} filter: ${value}`);
            chips.append(chip);
        }
    }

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
            }), page));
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
            if (page.facets && !facetOptions) {
                facetOptions = page.facets;
                updateChips();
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
    updateChips();
    load();
    return () => request?.abort();
}
