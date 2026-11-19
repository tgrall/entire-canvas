let nextId = 0;

function icon(path) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("aria-hidden", "true");
    const line = document.createElementNS(svg.namespaceURI, "path");
    line.setAttribute("d", path);
    svg.append(line);
    return svg;
}

export function filterRow(label, onClick, { checked, next = false } = {}) {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "filter-row";
    const text = document.createElement("span");
    text.textContent = label;
    row.append(text);
    if (checked != null) {
        row.setAttribute("aria-pressed", String(checked));
        if (checked) row.append(icon("M4 8l2.5 3L12 5"));
    } else if (next) {
        row.append(icon("M6 4l4 4-4 4"));
    }
    row.addEventListener("click", onClick);
    return row;
}

export function filterPopover(label, render) {
    const root = document.createElement("div");
    root.className = "filter-control";
    const trigger = document.createElement("button");
    trigger.type = "button";
    trigger.className = "filter-trigger";
    trigger.title = label;
    trigger.setAttribute("aria-label", label);
    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.append(icon("M2 4h12M4.5 8h7M7 12h2"));
    const panel = document.createElement("div");
    panel.id = `entire-filter-${++nextId}`;
    panel.className = "filter-panel";
    panel.setAttribute("popover", "auto");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", label);
    trigger.setAttribute("popovertarget", panel.id);
    root.append(trigger, panel);

    function position() {
        const anchor = trigger.getBoundingClientRect();
        const width = document.documentElement.clientWidth;
        const height = document.documentElement.clientHeight;
        const below = height - anchor.bottom - 12;
        const above = anchor.top - 12;
        const flip = below < Math.min(panel.scrollHeight, 240) && above > below;
        panel.style.right = `${Math.max(8, Math.min(width - panel.offsetWidth - 8, width - anchor.right))}px`;
        panel.style.top = flip ? "auto" : `${anchor.bottom + 4}px`;
        panel.style.bottom = flip ? `${height - anchor.top + 4}px` : "auto";
        panel.style.maxHeight = `${Math.max(0, flip ? above : below)}px`;
    }
    root.addEventListener("filter-position", position);
    const focusRow = last => {
        const rows = [...panel.querySelectorAll(".filter-row:not(:disabled)")];
        (last ? rows.at(-1) : rows[0])?.focus();
    };
    const close = () => {
        panel.hidePopover();
        trigger.focus();
    };
    panel.addEventListener("beforetoggle", event => {
        if (event.newState === "open") render(panel, close, position);
    });
    panel.addEventListener("toggle", () => {
        if (panel.matches(":popover-open")) position();
    });
    root.addEventListener("keydown", event => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        const up = event.key === "ArrowUp";
        if (event.target === trigger) {
            event.preventDefault();
            if (!panel.matches(":popover-open")) panel.showPopover({ source: trigger });
            position();
            focusRow(up);
        } else if (event.target.matches(".filter-row")) {
            event.preventDefault();
            const rows = [...panel.querySelectorAll(".filter-row:not(:disabled)")];
            const index = rows.indexOf(event.target);
            rows[(index + (up ? -1 : 1) + rows.length) % rows.length]?.focus();
        }
    });
    return root;
}

// Only open panels need to follow their triggers when a scroll container moves.
function repositionFilters() {
    for (const panel of document.querySelectorAll(".filter-panel:popover-open")) {
        panel.parentElement.dispatchEvent(new Event("filter-position"));
    }
}
window.addEventListener("scroll", repositionFilters, { capture: true, passive: true });
window.addEventListener("resize", repositionFilters);

export function choiceFilter(label, choices, current, onChange) {
    return filterPopover(label, (panel, close) => {
        panel.replaceChildren(...choices.map(([value, text]) => filterRow(text, () => {
            close();
            if (value !== current()) onChange(value);
        }, { checked: value === current() })));
    });
}
