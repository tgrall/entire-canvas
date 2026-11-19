import { timelineAvatar } from "./timeline.mjs";

// SVG geometry from entire.io/frontend/src/components/primitives/icons.
const dot = '<circle cx="8" cy="8" r="3" fill="currentColor"/>';
const icons = {
    planning: `<path opacity=".3" d="M8 1C4.13401 1 1 4.13401 1 8C1 11.866 4.13401 15 8 15C11.866 15 15 11.866 15 8" stroke="currentColor" stroke-width="2"/><path d="M15 8C15 4.13401 11.866 1 8 1" stroke="currentColor" stroke-width="2"/>${dot}`,
    building: `<path d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1" stroke="currentColor" stroke-width="2"/><path opacity=".3" d="M8 1C4.13401 1 .999999 4.13401 .999999 8C1 11.866 4.13401 15 8 15" stroke="var(--trail-subtitle-icon-muted)" stroke-width="2"/>${dot}`,
    reviewing: `<path d="M1 8C1 11.866 4.13401 15 8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1" stroke="currentColor" stroke-width="2"/><path opacity=".3" d="M8 1C4.13401 1 1 4.13401 1 8" stroke="var(--trail-subtitle-icon-muted)" stroke-width="2"/>${dot}`,
    complete: `<circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>${dot}`,
    closed: '<circle opacity=".3" cx="8" cy="8" r="7" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M10 6L6 10M6 6L10 10" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    type: '<path d="M12.2929 3.70711C12.9229 3.07714 14 3.52331 14 4.41421V13C14 13.5523 13.5523 14 13 14H4.41421C3.52331 14 3.07714 12.9229 3.70711 12.2929L12.2929 3.70711Z" fill="currentColor"/>',
    none: '<path d="M11 8C11 7.44772 11.4477 7 12 7H14C14.5523 7 15 7.44772 15 8C15 8.55228 14.5523 9 14 9H12C11.4477 9 11 8.55228 11 8ZM1 8C1 7.44772 1.44772 7 2 7H4C4.55228 7 5 7.44772 5 8C5 8.55228 4.55228 9 4 9H2C1.44772 9 1 8.55228 1 8ZM6 8C6 7.44772 6.44772 7 7 7H9C9.55228 7 10 7.44772 10 8C10 8.55228 9.55228 9 9 9H7C6.44772 9 6 8.55228 6 8Z" fill="currentColor"/>',
    urgent: '<path fill-rule="evenodd" clip-rule="evenodd" d="M13 1C14.1046 1 15 1.89543 15 3V13C15 14.1046 14.1046 15 13 15H3C1.89543 15 1 14.1046 1 13V3C1 1.89543 1.89543 1 3 1H13ZM8 10C7.4478 10.0001 7 10.4478 7 11C7 11.5522 7.4478 11.9999 8 12C8.55219 11.9999 9 11.5522 9 11C9 10.4478 8.55219 10.0001 8 10ZM7.30273 4C7.00692 4 6.77622 4.25546 6.80566 4.5498L7.20508 8.54785C7.23068 8.8034 7.44628 8.99805 7.70312 8.99805H8.29785C8.55453 8.99786 8.76932 8.80328 8.79492 8.54785L9.19531 4.5498C9.22474 4.25553 8.99298 4.00012 8.69727 4H7.30273Z" fill="currentColor"/>',
    unassigned: '<circle cx="8" cy="8" r="7" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2.5 2.5" stroke-linecap="round"/>',
};
const bars = [
    "M1 10C1 9.44772 1.44772 9 2 9H3C3.55228 9 4 9.44772 4 10V14C4 14.5523 3.55228 15 3 15H2C1.44772 15 1 14.5523 1 14V10Z",
    "M6.5 6C6.5 5.44772 6.94772 5 7.5 5H8.5C9.05228 5 9.5 5.44772 9.5 6V14C9.5 14.5523 9.05228 15 8.5 15H7.5C6.94772 15 6.5 14.5523 6.5 14V6Z",
    "M12 2C12 1.44772 12.4477 1 13 1H14C14.5523 1 15 1.44772 15 2V14C15 14.5523 14.5523 15 14 15H13C12.4477 15 12 14.5523 12 14V2Z",
];
for (const [level, name] of ["low", "medium", "high"].entries()) {
    icons[name] = bars.map((d, index) => `<path d="${d}" fill="currentColor" opacity="${index <= level ? 1 : .3}"/>`).join("");
}

const text = value => typeof value === "string" ? value.trim() : "";
const label = value => text(value).replace(/[_-]/g, " ").replace(/^\w/, c => c.toUpperCase());
const strings = value => Array.isArray(value) ? value.map(text).filter(Boolean) : [];
const accountId = value => text(value).replace(/^(ulid|account):/i, "").toLowerCase();

function node(tag, value, className) {
    const element = document.createElement(tag);
    if (value) element.textContent = value;
    if (className) element.className = className;
    return element;
}

function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", "16");
    svg.setAttribute("height", "16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("aria-hidden", "true");
    svg.innerHTML = Object.hasOwn(icons, name) ? icons[name] : "";
    return svg;
}

function property(name, value, glyph, state) {
    const item = node("span", null, "trail-subtitle-property");
    item.dataset.property = name;
    item.dataset.value = state;
    item.setAttribute("role", "group");
    item.setAttribute("aria-label", `${label(name)}: ${value}`);
    item.append(glyph, node("span", value));
    return item;
}

function assigneeRefs(detail) {
    const logins = strings(detail.assignees);
    return [...new Set(logins.length ? logins : strings(detail.assigneeAccountIds).map(id => `ulid:${id}`))];
}

function assigneePeople(detail) {
    const profiles = Array.isArray(detail.assigneeProfiles) ? detail.assigneeProfiles : [];
    return assigneeRefs(detail).map(ref => {
        const profile = profiles.find(person => person && (
            accountId(person.accountId || person.identity?.account_id) === accountId(ref)
            || text(person.login).toLowerCase() === ref.toLowerCase()));
        const login = text(profile?.login) || (/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(ref) ? ref : "");
        const name = text(profile?.identity?.display_name) || text(profile?.displayName) || login || "Assigned";
        const avatar = timelineAvatar(profile?.identity?.avatar_url || profile?.avatarUrl)
            || (login ? `https://avatars.githubusercontent.com/${encodeURIComponent(login)}?s=40` : null);
        return { name, avatar };
    });
}

function metadataRow(detail) {
    const row = node("div", null, "trail-subtitle");
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Trail properties");
    const phase = detail.status === "closed" ? "closed"
        : detail.status === "merged" ? "complete"
        : detail.phase || (detail.changes?.length ? "building" : "planning");
    row.append(property("status", label(phase), icon(phase), phase));
    if (detail.type) row.append(property("type", label(detail.type), icon("type"), detail.type));
    const priority = detail.priority || "none";
    row.append(property("priority", priority === "none" ? "No priority" : label(priority), icon(priority), priority));

    const people = assigneePeople(detail);
    const avatars = node("span", null, "trail-subtitle-avatars");
    for (const person of people.slice(0, 4)) {
        const avatar = node("span", person.name[0].toUpperCase(), "trail-subtitle-avatar");
        avatar.title = person.name;
        if (person.avatar) {
            const image = node("img");
            image.src = person.avatar;
            image.alt = "";
            image.referrerPolicy = "no-referrer";
            image.addEventListener("error", () => image.remove(), { once: true });
            avatar.append(image);
        }
        avatars.append(avatar);
    }
    if (people.length > 4) avatars.append(node("span", `+${people.length - 4}`, "trail-subtitle-avatar"));
    const assignees = property("assignees", people.length === 0 ? "Unassigned"
        : people.length === 1 ? people[0].name : `${people.length} assignees`,
        people.length ? avatars : icon("unassigned"), people.length ? "assigned" : "unassigned");
    if (people.length) assignees.title = people.map(person => person.name).join(", ");
    row.append(assignees);
    return row;
}

export function renderTrailMetadata(target, detail, get) {
    const request = new AbortController();
    target.replaceChildren(metadataRow(detail));
    if (assigneeRefs(detail).length && !Array.isArray(detail.assigneeProfiles) && detail.project?.jurisdiction) {
        const feedback = node("div", "Loading assignee details...", "trail-subtitle-feedback muted");
        feedback.setAttribute("role", "status");
        target.append(feedback);
        async function load() {
            feedback.textContent = "Loading assignee details...";
            try {
                const profiles = await get("trail-assignees", {
                    id: detail.number, jurisdiction: detail.project.jurisdiction,
                }, { signal: request.signal });
                if (!request.signal.aborted) {
                    target.replaceChildren(metadataRow({ ...detail, assigneeProfiles: profiles }));
                }
            } catch (error) {
                if (request.signal.aborted) return;
                feedback.textContent = `Could not load assignee details: ${error.message} `;
                const retry = node("button", "Retry");
                retry.type = "button";
                retry.addEventListener("click", load);
                feedback.append(retry);
            }
        }
        load();
    }
    return () => request.abort();
}
