import { renderMarkdown } from "./markdown.mjs";
import { createLoader } from "./loader.mjs";
import { timelineTitle, timelineDay, timelineAvatar } from "./timeline.mjs";
import { changeDiffUrl, findingDiffUrl } from "./finding-link.mjs";
import { choiceFilter } from "./filter-ui.mjs";
import { entireExternalLink, entireRepositoryUrl } from "./external-link.mjs";
import { renderTrailMetadata } from "./trail-metadata.mjs";

const rows = value => Array.isArray(value) ? value.filter(row => row && typeof row === "object") : [];
const numbered = row => Number.isSafeInteger(row.number) && row.number > 0;
const label = value => typeof value === "string" ? value.replace(/[_-]/g, " ").replace(/^\w/, c => c.toUpperCase()) : "";
const trailState = trail => trail.status === "closed" ? "closed" : trail.phase || trail.status;
const date = value => typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value) : null;

function node(tag, text, cls) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
}

function button(text, click, cls) {
    const element = node("button", text, cls);
    element.addEventListener("click", click);
    return element;
}

function badge(value) {
    const element = node("span", label(value), "trail-badge");
    element.dataset.state = value;
    return element;
}

function changeStatus(change) {
    return change.status === "open" && (change.readiness === "in_review" || change.ready_for_review)
        ? "in_review" : change.status;
}

function link(text, value) {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value)) return null;
    const element = node("a", text, "trail-link");
    element.href = value;
    element.target = "_blank";
    element.rel = "noopener noreferrer";
    return element;
}

function lazyPages(target, read, append, { name, empty }) {
    const feedback = node("div", null, "muted");
    feedback.setAttribute("role", "status");
    const controls = node("div", null, "trail-activity-controls");
    const pending = node("div");
    target.append(pending, feedback, controls);
    let active = true;
    let loading = false;
    let finished = false;
    let nextToken;
    let total = 0;
    const seenTokens = new Set();
    const observer = new IntersectionObserver(entries => {
        if (entries.some(entry => entry.isIntersecting && entry.target === controls.firstChild)) {
            controls.firstChild.click();
        }
    }, { rootMargin: "0px 0px 80px 0px" });

    async function load(token) {
        if (!active || loading || finished) return;
        loading = true;
        observer.disconnect();
        const trigger = controls.firstChild;
        if (trigger) trigger.setAttribute("aria-disabled", "true");
        feedback.textContent = "";
        pending.replaceChildren(createLoader(`Loading ${name}`, { compact: true }));
        try {
            const page = await read(token);
            if (!active) return;
            if (!Array.isArray(page?.items)) throw new Error(`Entire returned unrecognized ${name}.`);
            const next = page.nextPageToken;
            if (next && seenTokens.has(next)) throw new Error("Entire repeated a pagination token.");
            if (next) seenTokens.add(next);
            total += append(page.items);
            nextToken = next;
            finished = !next;
            feedback.textContent = page.incomplete ? `Entire could not load all ${name}.`
                : !next && total === 0 ? empty : "";
            if (next) {
                const more = trigger || button("", () => load(nextToken));
                more.textContent = `Load more ${name}`;
                more.removeAttribute("aria-disabled");
                if (!trigger) controls.append(more);
                observer.observe(more);
            } else if (trigger === document.activeElement) {
                trigger.textContent = `No more ${name}`;
            } else controls.replaceChildren();
        } catch (error) {
            if (!active) return;
            feedback.textContent = `Unable to load ${name}: ${error.message}`;
            if (trigger) {
                trigger.textContent = "Retry";
                trigger.removeAttribute("aria-disabled");
            } else controls.append(button("Retry", () => load(token)));
        } finally {
            pending.replaceChildren();
            loading = false;
        }
    }

    load();
    return () => {
        active = false;
        observer.disconnect();
        pending.replaceChildren();
    };
}

const trailPhaseOrder = ["building", "planning", "complete", "closed", "other"];

function trailListRow(trail, open, project, repository) {
    const row = node("div", null, "trail-list-entry");
    const main = button(null, () => open(trail.number), "trail-list-row");
    const priority = node("span", null, "trail-list-priority");
    const level = { low: 1, medium: 2, high: 3, urgent: 3 }[trail.priority];
    priority.title = level ? `${label(trail.priority)} priority` : "No priority";
    priority.setAttribute("role", "img");
    priority.setAttribute("aria-label", priority.title);
    for (let i = 0; i < 3; i++) {
        const bar = node("i");
        if (level && i >= level) bar.className = "muted-bar";
        priority.append(bar);
    }
    if (!level) priority.classList.add("no-priority");

    const title = node("span", null, "trail-list-title");
    title.append(node("strong", trail.title || `Trail #${trail.number}`));
    if (["ready", "in_review"].includes(trail.readiness)) title.append(badge(trail.readiness));
    const type = node("span", null, "trail-list-type");
    if (trail.type) type.append(badge(trail.type));
    const people = Array.isArray(trail.assignees) ? trail.assignees.filter(value => typeof value === "string" && value.trim()) : [];
    const person = people.find(value => !value.startsWith("account:"));
    const assigned = Boolean(people.length || trail.assigneeAccountIds?.length);
    const avatar = node("span", assigned ? person?.trim().slice(0, 1).toUpperCase() || "?" : null, "trail-list-avatar");
    avatar.dataset.assigned = String(assigned);
    avatar.title = person || (assigned ? "Assigned" : "Unassigned");
    avatar.setAttribute("role", "img");
    avatar.setAttribute("aria-label", avatar.title);
    const updated = node("span", null, "trail-list-updated");
    const time = relativeTimestamp(trail.lastActivityAt || trail.createdAt, true);
    if (time) updated.append(time);
    main.append(priority, node("span", `#${trail.number}`, "muted trail-list-number"), title, type, avatar, updated);
    row.append(main);
    const link = entireExternalLink(
        entireRepositoryUrl(project, repository, `/trails/${trail.number}`),
        `Open trail #${trail.number} on Entire.com`,
    );
    if (link) row.append(link);
    return row;
}

export function renderTrailList(target, status, open, filter, get, project, repository) {
    const bar = node("div", null, "trail-bar");
    const statusFilter = choiceFilter("Filter trails by status", ["open", "closed", "all"].map(value => [value, label(value)]), () => status, value => {
        filter(value);
        target.querySelector(".filter-trigger")?.focus();
    });
    statusFilter.firstElementChild.setAttribute("aria-description", label(status));
    bar.append(node("h2", "Trails"), statusFilter);
    target.append(bar);
    const list = node("div", null, "trail-list");
    target.append(list);
    const seen = new Set();
    const groups = new Map();
    function groupFor(trail) {
        const phase = trailState(trail);
        const index = trailPhaseOrder.indexOf(phase);
        const rank = index < 0 ? trailPhaseOrder.length - 1 : index;
        if (!groups.has(rank)) {
            const group = node("details", null, "trail-list-group");
            group.open = true;
            group.dataset.phase = trailPhaseOrder[rank];
            const heading = node("summary", null, "trail-list-group-heading");
            const icon = node("span", null, "trail-list-phase-icon");
            icon.setAttribute("aria-hidden", "true");
            const total = node("span", null, "muted trail-list-group-count");
            total.title = "Trails loaded in this group";
            heading.append(icon, node("span", label(trailPhaseOrder[rank])), total);
            const content = node("div");
            group.append(heading, content);
            const next = trailPhaseOrder.findIndex((_, position) => position > rank && groups.has(position));
            list.insertBefore(group, groups.get(next)?.group ?? null);
            groups.set(rank, { group, content, total });
        }
        return groups.get(rank);
    }
    const stop = lazyPages(target, pageToken => get("trails", { status, ...(pageToken ? { pageToken } : {}) }), items => {
        let count = 0;
        for (const trail of rows(items).filter(numbered)) {
            if (seen.has(trail.number)) continue;
            seen.add(trail.number);
            const { content, total } = groupFor(trail);
            content.append(trailListRow(trail, open, project, repository));
            total.textContent = content.childElementCount;
            count++;
        }
        return count;
    }, { name: "trails", empty: "No trails match this filter." });
    return () => {
        stop();
    };
}

const mergeGateNames = { approvals: "Approvals", findings: "Findings", checks: "Checks", up_to_date: "Up to date", base_checks: "Base checks" };
const mergeGateOrder = ["approvals", "findings", "plugin", "checks", "up_to_date", "base_checks", "eval"];
const gateType = gate => gate.gate_type || gate.gate_key;
const gateName = gate => (gateType(gate) === "plugin" ? label(gate.gate_key) : mergeGateNames[gateType(gate)])
    || label(gate.gate_key || gate.gate_type) || "Merge gate";
const gateNote = gate => typeof gate.rationale === "string" ? gate.rationale.trim() : "";
const mergeTone = status => ["passed", "success", "clean"].includes(status) ? "success"
    : ["failed", "error", "conflicting", "failure", "timed_out", "action_required"].includes(status) ? "blocked"
    : ["pending", "queued", "in_progress", "requested", "waiting"].includes(status) ? "pending" : "neutral";

export function mergeCard(change) {
    const merge = change.mergeability;
    const gates = rows(merge?.gates).sort((a, b) => {
        const rank = gate => {
            const index = mergeGateOrder.indexOf(gateType(gate));
            return index < 0 ? mergeGateOrder.length : index;
        };
        return Number(a.blocking === false) - Number(b.blocking === false) || rank(a) - rank(b);
    });
    const checks = rows(merge?.checks?.runs);
    const terminal = ["merged", "closed"].includes(change.status);
    const card = node("section", null, "trail-card trail-merge");
    const header = node("div", null, "trail-merge-head");
    const copy = node("div");
    const failures = gates.filter(gate => gate.blocking !== false && mergeTone(gate.status) === "blocked");
    const pending = gates.filter(gate => gate.blocking !== false && mergeTone(gate.status) === "pending");
    const conflicts = merge?.conflict_status === "conflicting";
    const status = change.status === "merged" ? "Merged"
        : change.status === "closed" ? "Closed"
        : merge?.mergeable === true ? "Ready to merge"
        : failures.length || conflicts ? "Merge blocked"
        : pending.length ? "Waiting on gates"
        : merge?.mergeable === false ? "Not ready to merge" : "Merge status unavailable";
    copy.append(node("h3", status));
    const blockers = (failures.length ? failures : pending).map(gate => `${gateName(gate)}: ${gateNote(gate) || label(gate.status)}`);
    if (conflicts) blockers.unshift("Branch: Merge conflicts");
    const description = terminal ? (change.status === "merged" && change.base ? `Changes were merged into ${change.base}.` : "")
        : merge?.mergeable === true ? "All required gates are satisfied." : blockers.join(" · ");
    if (description) copy.append(node("p", description));
    header.append(copy);
    const external = !terminal && entireExternalLink(change.url, "Open merge controls on Entire.com");
    if (external) {
        external.textContent = "Open in Entire ↗";
        external.classList.add("trail-merge-link");
        header.append(external);
    }
    card.append(header);
    if (terminal || !merge) return card;

    const upToDate = gates.find(gate => gateType(gate) === "up_to_date");
    const behind = merge.behind_by ?? upToDate?.value?.behind_by;
    const branchBehind = !conflicts && Number.isSafeInteger(behind) && behind > 0;
    if (branchBehind || merge.conflict_status) {
        const info = conflicts ? "Merge conflicts"
            : branchBehind ? `${behind} ${behind === 1 ? "commit" : "commits"} behind the base branch`
            : merge.conflict_status === "clean" && behind === 0 ? "Up to date" : label(merge.conflict_status);
        const branch = gateRow("Branch", info, branchBehind ? "blocked" : mergeTone(merge.conflict_status));
        branch.classList.add("trail-merge-branch");
        card.append(branch);
    }

    const group = node("div", null, "trail-merge-gates");
    let hasChecksGate = false;
    function checksRow(info, tone, note) {
        const group = node("details", null, "trail-checks");
        group.append(gateRow("Checks", info, tone, "summary"));
        const content = node("div", null, "trail-checks-body");
        if (note) content.append(node("p", note));
        for (const check of checks) {
            const state = check.conclusion || check.status;
            const row = gateRow(check.name || "Check", label(state), mergeTone(state));
            const external = link("Open check ↗", check.details_url);
            if (external) row.append(external);
            content.append(row);
        }
        group.append(content);
        return group;
    }
    for (const gate of gates) {
        const type = gateType(gate);
        if ((type === "up_to_date" && branchBehind) || (gate.blocking === false && gate.state === "disabled")) continue;
        const tone = mergeTone(gate.status);
        const rowTone = gate.blocking === false && tone === "blocked" ? "neutral" : tone;
        const count = gate.finding_count;
        if (type === "checks" && !hasChecksGate) {
            hasChecksGate = true;
            const passed = checks.filter(check => mergeTone(check.conclusion || check.status) === "success").length;
            group.append(checksRow(checks.length ? `${passed} of ${checks.length} passed` : tone === "neutral" ? "" : label(gate.status),
                rowTone, gateNote(gate) || (!checks.length ? "No CI check runs available." : "")));
        } else {
            const info = type === "approvals" && rowTone === "blocked" && !gate.value?.changes_requested && gate.status !== "error" ? "Required"
                : type === "findings" && rowTone === "blocked" && Number.isSafeInteger(count) && count > 0 ? `${count} blocking`
                : gateNote(gate) || label(gate.status);
            const row = gateRow(gateName(gate), info, rowTone);
            if (gateNote(gate) && info !== gateNote(gate)) row.title = gateNote(gate);
            group.append(row);
        }
    }
    if (!hasChecksGate && (checks.length || merge?.checks?.availability)) {
        const tones = checks.map(check => mergeTone(check.conclusion || check.status));
        const passed = tones.filter(tone => tone === "success").length;
        const tone = tones.includes("blocked") ? "blocked" : tones.includes("pending") ? "pending"
            : checks.length && passed === checks.length ? "success" : "neutral";
        group.append(checksRow(checks.length ? `${passed} of ${checks.length} passed` : "", tone,
            checks.length ? "" : merge.checks.availability === "available" ? "No CI check runs reported." : `CI checks: ${label(merge.checks.availability)}`));
    }
    if (group.childElementCount) card.append(group);
    return card;
}

function reviewCards(change) {
    const reviews = rows(change.mergeability?.gates).filter(gate => /review|slop/i.test(gate.gate_key || gate.gate_type || ""));
    if (!reviews.length) return null;
    const group = node("div", null, "trail-reviews");
    for (const review of reviews) {
        const card = node("div", null, "trail-card trail-card-head");
        const header = node("div", null, "trail-bar");
        header.append(node("strong", label(review.gate_key || review.gate_type)));
        if (review.status) header.append(badge(review.status));
        card.append(header);
        if (review.rationale) card.append(node("div", review.rationale, "muted"));
        group.append(card);
    }
    return group;
}

function gateRow(title, info, tone, tag = "div") {
    const row = node(tag, null, "trail-gate");
    row.dataset.tone = tone;
    const icon = node("span", null, "trail-merge-glyph");
    icon.setAttribute("aria-hidden", "true");
    const text = node("span", null, "trail-gate-text");
    text.append(node("span", title, "trail-gate-name"));
    if (info) text.append(node("span", info, "trail-gate-info"));
    row.append(icon, text);
    return row;
}

function appendActivity(target, items, previousDay) {
    for (const event of rows(items)) {
        const time = date(event.occurredAt || event.occurred_at);
        const day = time ? timelineDay(time) : "Date unknown";
        if (day !== previousDay) target.append(node("h4", day, "muted trail-timeline-day"));
        previousDay = day;
        const actor = event.actor?.identity?.display_name || event.actor?.label || event.actor?.login;
        const row = node("div", null, "trail-event");
        const initials = actor?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join("").toUpperCase();
        const mark = node("span", initials || (event.actor?.identity?.kind === "agent" ? "AI" : "–"), "trail-event-avatar");
        mark.setAttribute("aria-hidden", "true");
        const avatar = timelineAvatar(event.actor?.identity?.avatar_url);
        if (avatar) {
            const image = node("img");
            image.alt = "";
            image.loading = "lazy";
            image.referrerPolicy = "no-referrer";
            image.src = avatar;
            image.addEventListener("error", () => image.remove(), { once: true });
            mark.append(image);
        }
        const text = node("div", null, "trail-event-title");
        text.append(node("span", timelineTitle(event)));
        if (actor) text.append(node("span", ` by ${actor}`, "muted"));
        if (Number.isFinite(event.findingCount)) text.append(node("span", ` · ${event.findingCount} ${event.findingCount === 1 ? "finding" : "findings"}`, "muted"));
        const stats = node("span", null, "trail-event-stats");
        if (Number.isFinite(event.additions)) stats.append(node("span", `+${event.additions}`, "trail-good"));
        if (Number.isFinite(event.deletions)) stats.append(node("span", `−${event.deletions}`, "trail-remove"));
        if (typeof event.commitSha === "string") stats.append(node("code", event.commitSha.slice(0, 7), "muted"));
        if (time) {
            const clock = node("time", time.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }), "muted");
            clock.dateTime = time.toISOString();
            clock.title = time.toLocaleString();
            stats.append(clock);
        }
        row.append(mark, text, stats);
        target.append(row);
    }
    return previousDay;
}

const findingLevels = ["critical", "high", "medium", "low", "other"];
const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: "auto", style: "narrow" });

function relativeTimestamp(value, weeks = false) {
    const time = date(value);
    if (!time) return null;
    const minutes = (time.getTime() - Date.now()) / 60_000;
    const [unit, scale] = weeks && Math.abs(minutes) >= 10080 ? ["week", 10080] : Math.abs(minutes) >= 1440 ? ["day", 1440] :
        Math.abs(minutes) >= 60 ? ["hour", 60] : ["minute", 1];
    const element = node("time", relativeTime.format(Math.trunc(minutes / scale), unit), "muted");
    element.dateTime = time.toISOString();
    element.title = time.toLocaleString();
    return element;
}

function findingIcon() {
    const icon = node("span", null, "trail-finding-icon");
    icon.setAttribute("aria-hidden", "true");
    for (const [file, theme] of [
        ["entire-symbol-dark-icon.svg", "dark"],
        ["entire-symbol-light-icon.svg", "light"],
    ]) {
        const image = node("img");
        image.src = `./${file}`;
        image.className = `trail-finding-icon-${theme}`;
        icon.append(image);
    }
    return icon;
}

function findingDiscussion(change, finding, jurisdiction, get) {
    const thread = node("details", null, "trail-finding-thread");
    const trigger = node("summary", "View conversation");
    const contents = node("div", null, "trail-finding-thread-content");
    thread.append(trigger, contents);
    let loading = false;
    let loaded = false;

    function appendMessage(message, nested = false) {
        if (typeof message.body !== "string" || !message.body.trim()) return;
        const reply = node("article", null, nested ? "trail-finding-reply trail-finding-reply-nested" : "trail-finding-reply");
        const meta = node("div", null, "trail-finding-reply-meta");
        meta.append(node("strong", message.author || (message.status ? "Status update" : "Comment")));
        const time = relativeTimestamp(message.created_at);
        if (time) meta.append(time);
        if (message.status) meta.append(badge(message.status));
        const body = node("div", null, "trail-markdown");
        body.innerHTML = renderMarkdown(message.body);
        reply.append(meta, body);
        contents.append(reply);
    }

    async function load() {
        if (loading || loaded) return;
        loading = true;
        const pending = node("div", null, "muted trail-finding-thread-message");
        pending.append(createLoader("Loading conversation", { compact: true }));
        contents.replaceChildren(pending);
        try {
            const result = finding.discussionId ? await get("finding-discussion", {
                id: change.number, repositoryId: change.repositoryId,
                discussionId: finding.discussionId, jurisdiction,
            }) : { messages: [] };
            const note = result.statusNote ?? { body: finding.statusReason, status: finding.status };
            contents.replaceChildren();
            appendMessage(note);
            for (const message of rows(result.messages)) {
                appendMessage(message);
                for (const reply of rows(message.replies)) appendMessage(reply, true);
            }
            if (!contents.childElementCount) contents.append(node("div", "No comments yet.", "muted trail-finding-thread-message"));
            loaded = true;
        } catch (error) {
            const feedback = node("div", `Unable to load conversation: ${error.message}`, "muted trail-finding-thread-message");
            feedback.setAttribute("role", "status");
            contents.replaceChildren(feedback, button("Retry", load, "trail-finding-thread-retry"));
        } finally {
            loading = false;
        }
    }
    thread.addEventListener("toggle", () => {
        trigger.textContent = thread.open ? "Hide conversation" : "View conversation";
        if (thread.open) load();
    });
    return thread;
}

function findingState({ status, staleOutcome }) {
    return status === "open" && staleOutcome === "stale" ? "stale" : status;
}

function findingTotals(title, output, change, get) {
    let request, cached;
    let hovered = false, focused = false;
    output.hidden = true;
    output.setAttribute("role", "status");
    title.tabIndex = 0;

    async function show() {
        output.hidden = false;
        if (cached) {
            output.textContent = cached;
            return;
        }
        if (request) return;
        const controller = new AbortController();
        request = controller;
        output.textContent = "Counting findings…";
        const counts = { open: 0, resolved: 0, dismissed: 0, stale: 0 };
        const seen = new Set();
        const cursors = new Set();
        let token;
        try {
            do {
                const page = await get("finding-status-page", {
                    repository: change.repository, id: change.number, ...(token ? { pageToken: token } : {}),
                }, { signal: controller.signal, priority: "low" });
                if (controller.signal.aborted) return;
                for (const finding of page.items) {
                    if (seen.has(finding.id)) continue;
                    const state = findingState(finding);
                    if (!Object.hasOwn(counts, state)) throw new Error("Unrecognized finding status.");
                    seen.add(finding.id);
                    counts[state]++;
                }
                token = page.nextPageToken;
                if (token && cursors.has(token)) throw new Error("Entire repeated a pagination token.");
                if (token) cursors.add(token);
            } while (token);
            cached = Object.entries(counts).map(([state, count]) => `${label(state)}: ${count}`).join(", ");
            output.textContent = cached;
        } catch {
            if (!controller.signal.aborted) output.textContent = "Could not count findings.";
        } finally {
            if (request === controller) request = undefined;
        }
    }

    const hide = () => { if (!hovered && !focused) output.hidden = true; };
    title.addEventListener("pointerenter", () => { hovered = true; show(); });
    title.addEventListener("pointerleave", () => { hovered = false; hide(); });
    title.addEventListener("focus", () => { focused = true; show(); });
    title.addEventListener("blur", () => { focused = false; hide(); });
    return () => {
        request?.abort();
        request = undefined;
    };
}

function renderFindings(target, change, jurisdiction, get, fixFinding, fixOpenFindings, initialStatus = "open") {
    const header = node("div", null, "trail-bar");
    let activeStatus = initialStatus;
    const choices = ["open", "resolved", "stale", "dismissed", "all"].map(value => [value, label(value)]);
    const filter = choiceFilter("Filter findings by status", choices, () => activeStatus, select);
    const results = node("div");
    const controls = node("div", null, "trail-findings-actions");
    const title = node("h3", "Findings");
    const totalLine = node("span", null, "muted trail-findings-totals");
    const stopTotals = findingTotals(title, totalLine, change, get);
    const feedback = node("div", null, "muted trail-finding-feedback");
    feedback.setAttribute("role", "status");
    const fixOpen = button("Fix open findings", async () => {
        fixOpen.disabled = true;
        feedback.textContent = "Queuing prompt in Copilot…";
        try {
            await fixOpenFindings();
            feedback.textContent = "Prompt queued in Copilot.";
        } catch (error) {
            feedback.textContent = error.message;
            fixOpen.disabled = false;
        }
    });
    fixOpen.title = "Queue a Copilot prompt for all open findings on this change";
    fixOpen.hidden = true;
    const openRequest = new AbortController();
    let firstOpenPage;
    function loadOpenPage(token) {
        return get("change-findings", {
            repository: change.repository, id: change.number, status: "open",
            ...(token ? { pageToken: token } : {}),
        }, { signal: openRequest.signal }).then(page => {
            if (!openRequest.signal.aborted && page.items.some(finding => findingState(finding) === "open")) fixOpen.hidden = false;
            return page;
        });
    }
    function initialOpenPage() {
        firstOpenPage ??= loadOpenPage().catch(error => {
            firstOpenPage = undefined;
            throw error;
        });
        return firstOpenPage;
    }
    controls.append(fixOpen, filter);
    header.append(title, totalLine, controls);
    target.append(header, feedback, results);

    let stop;
    function select(status) {
        activeStatus = status;
        stop?.();
        results.replaceChildren();
        filter.firstElementChild.setAttribute("aria-description", label(status));
        const list = node("div", null, "trail-findings-list");
        const groups = new Map();
        function groupFor(value) {
            const index = findingLevels.indexOf(typeof value === "string" ? value.toLowerCase() : "");
            const level = index < 0 ? findingLevels.length - 1 : index;
            if (!groups.has(level)) {
                const group = node("section", null, "trail-finding-group");
                group.dataset.level = findingLevels[level];
                const heading = node("h4", null, "trail-finding-level");
                const bars = node("span", null, "trail-finding-bars");
                bars.setAttribute("aria-hidden", "true");
                bars.append(node("i"), node("i"), node("i"));
                heading.append(bars, label(findingLevels[level]));
                group.append(heading);
                const next = findingLevels.findIndex((_, position) => position > level && groups.has(position));
                list.insertBefore(group, groups.get(next) ?? null);
                groups.set(level, group);
            }
            return groups.get(level);
        }
        results.append(list);
        stop = lazyPages(results, pageToken => status === "open"
            ? pageToken ? loadOpenPage(pageToken) : initialOpenPage()
            : get("change-findings", {
            repository: change.repository, id: change.number, status, ...(pageToken ? { pageToken } : {}),
        }), items => {
            const findings = rows(items);
            for (const finding of findings) {
                const entry = node("article", null, "trail-card trail-finding");
                const heading = node("div", null, "trail-finding-heading");
                const summary = node("div", null, "trail-finding-summary");
                summary.append(findingIcon(), node("strong", finding.title || "Finding"));
                const time = relativeTimestamp(finding.createdAt);
                if (time) summary.append(time);
                const state = findingState(finding);
                const { filePath, startLine, reviewCommentId } = finding.location ?? {};
                heading.append(summary);
                if (state && state !== "open") heading.append(badge(state));
                const feedback = node("div", null, "muted trail-finding-feedback");
                feedback.setAttribute("role", "status");
                if (typeof filePath === "string" && filePath) {
                    const line = Number.isSafeInteger(startLine) && startLine > 0 ? startLine : undefined;
                    const location = line ? `${filePath}:${line}` : filePath;
                    const text = node("code", location, "muted trail-finding-location");
                    const open = link("↗", findingDiffUrl(change.url, reviewCommentId));
                    if (open) {
                        open.classList.add("trail-finding-external");
                        open.title = "Open finding on Entire.com";
                        open.setAttribute("aria-label", `Open finding at ${location} on Entire.com (opens externally)`);
                        text.append(" ", open);
                    }
                    summary.append(text);
                }
                if (typeof finding.id === "string" && finding.id) {
                    const fix = button("Fix me", async () => {
                        fix.disabled = true;
                        feedback.textContent = "Queuing prompt…";
                        try {
                            const description = [finding.description, finding.title, finding.body]
                                .map(value => typeof value === "string" ? value.split(/\r?\n/).find(line => line.trim())?.trim() : undefined)
                                .find(Boolean);
                            const preview = description && Array.from(description.replace(/\s+/g, " ")).slice(0, 52).join("");
                            await fixFinding(finding.id, preview);
                            feedback.textContent = "Prompt queued in Copilot.";
                        } catch (error) {
                            feedback.textContent = error.message || "Could not queue the prompt.";
                            fix.disabled = false;
                        }
                    }, "trail-finding-fix");
                    fix.title = "Send a fix prompt to this Copilot session";
                    summary.append(fix);
                }
                entry.append(heading, feedback);
                if (typeof finding.body === "string" && finding.body.trim()) {
                    const body = node("div", null, "trail-markdown trail-finding-body");
                    body.innerHTML = renderMarkdown(finding.body);
                    entry.append(body);
                }
                if (finding.discussionId || finding.statusReason) {
                    entry.append(findingDiscussion(change, finding, jurisdiction, get));
                }
                groupFor(finding.severity).append(entry);
            }
            return findings.length;
        }, { name: "findings", empty: status === "all" ? "No findings." : `No ${status} findings.` });
    }

    select(initialStatus);
    if (initialStatus !== "open") {
        async function checkOpenFindings() {
            try {
                let page = await initialOpenPage();
                const seen = new Set();
                while (fixOpen.hidden && page.nextPageToken && !openRequest.signal.aborted) {
                    if (seen.has(page.nextPageToken)) throw new Error("Entire repeated a pagination token.");
                    seen.add(page.nextPageToken);
                    page = await loadOpenPage(page.nextPageToken);
                }
            } catch (error) {
                if (!openRequest.signal.aborted) {
                    feedback.replaceChildren(node("span", `Could not check open findings: ${error.message} `),
                        button("Retry", () => { feedback.replaceChildren(); checkOpenFindings(); }));
                }
            }
        }
        checkOpenFindings();
    }
    return () => {
        openRequest.abort();
        stopTotals();
        stop?.();
    };
}

function renderChangeSessions(target, change, get, openSession) {
    const list = node("ul", null, "trail-card trail-session-list");
    list.hidden = true;
    target.append(node("h3", "Sessions"), list);
    return lazyPages(target, () => get("change-sessions", { repository: change.repository, id: change.number }), items => {
        const sessions = rows(items);
        for (const session of sessions) {
            const item = node("li");
            const title = typeof session.displayName === "string" ? session.displayName.trim() : "";
            const row = openSession && session.sessionId
                ? button(null, () => openSession(session.sessionId, change), "trail-session-row")
                : node("div", null, "trail-session-row");
            const agent = badge(session.agent === "Copilot CLI" ? "Copilot" : session.agent || "Unknown agent");
            agent.classList.add("trail-session-agent");
            const model = typeof session.model === "string" ? session.model.trim() : "";
            const claudeModel = /^claude-(haiku|sonnet|opus)-(\d+)[.-](\d+)$/.exec(model);
            const modelName = claudeModel ? `${label(claudeModel[1])} ${claudeModel[2]}.${claudeModel[3]}` : model;
            const steps = Number.isSafeInteger(session.stepCount) && session.stepCount >= 0
                ? `${session.stepCount} ${session.stepCount === 1 ? "step" : "steps"}` : "Steps unknown";
            row.append(node("strong", title || "Untitled session"), agent,
                node("span", modelName || "Model unknown", "muted trail-session-model"),
                node("span", steps, "muted trail-session-steps"));
            item.append(row);
            list.append(item);
        }
        if (sessions.length) list.hidden = false;
        return sessions.length;
    }, { name: "sessions", empty: "No sessions are linked to this change." });
}

function renderMemories(target, change, jurisdiction, get) {
    const list = node("div", null, "trail-card trail-memory-list");
    list.hidden = true;
    target.append(node("h3", "Memories"), list);
    const request = new AbortController();
    const stop = lazyPages(target, () => get("change-memories", {
        id: change.number, repositoryId: change.repositoryId, jurisdiction,
    }, { signal: request.signal }), items => {
        for (const memory of items) {
            const row = node("details", null, "trail-memory");
            row.dataset.status = memory.status;
            const summary = node("summary");
            const icon = node("span", null, "trail-memory-icon");
            icon.setAttribute("aria-hidden", "true");
            const text = node("span", memory.text.trim() || "No memory text", "trail-memory-text");
            summary.append(icon, text);
            row.append(summary);
            if (memory.status === "superseded") summary.title = "Superseded memory";
            list.append(row);
        }
        list.hidden = !list.childElementCount;
        return items.length;
    }, { name: "memories", empty: "No memories are linked to this change." });
    return () => { request.abort(); stop(); };
}

function renderActivity(target, change, get) {
    const list = node("div");
    target.append(node("h3", "Change activity"), list);
    let previousDay;
    return lazyPages(target, pageToken => get("change-activity", {
        repository: change.repository, id: change.number, ...(pageToken ? { pageToken } : {}),
    }), items => {
        previousDay = appendActivity(list, items, previousDay);
        return items.length;
    }, { name: "activity", empty: "No activity recorded for this change." });
}

function renderTrailTimeline(target, detail, get) {
    const list = node("div");
    const request = new AbortController();
    const seen = new Set();
    let previousDay;
    const repositories = new Map(rows(detail.changes).map(change => [change.repositoryId, change.repository]));
    target.append(node("h3", "Timeline"), list);
    const stop = lazyPages(target, pageToken => get("trail-activity", {
        id: detail.number, jurisdiction: detail.project?.jurisdiction, ...(pageToken ? { pageToken } : {}),
    }, { signal: request.signal }), items => {
        const events = items.filter(event => {
            if (seen.has(event.id)) return false;
            seen.add(event.id);
            return true;
        }).map(event => ({ ...event, repository: repositories.get(event.repository_id) || event.repository_id }));
        previousDay = appendActivity(list, events, previousDay);
        return events.length;
    }, { name: "timeline", empty: "No activity recorded for this trail." });
    return () => { request.abort(); stop(); };
}

const defaultSidebarShare = 30;
const minSidebarShare = 30;
const maxSidebarShare = 65;
let sidebarShare = defaultSidebarShare;

function resizeDivider(layout, sidebar) {
    const divider = node("div", null, "trail-divider");
    divider.tabIndex = 0;
    divider.setAttribute("role", "separator");
    divider.setAttribute("aria-label", "Trail sidebar width");
    divider.setAttribute("aria-orientation", "vertical");
    divider.setAttribute("aria-controls", sidebar.id);
    divider.setAttribute("aria-valuemin", String(minSidebarShare));
    divider.setAttribute("aria-valuemax", String(maxSidebarShare));
    divider.title = "Drag or use arrow keys to resize. Double-click to reset.";

    function resize(share) {
        sidebarShare = Math.min(maxSidebarShare, Math.max(minSidebarShare, share));
        layout.style.setProperty("--trail-sidebar-share", `${sidebarShare}%`);
        divider.setAttribute("aria-valuenow", String(Math.round(sidebarShare)));
        divider.setAttribute("aria-valuetext", `${Math.round(sidebarShare)}%`);
    }

    let drag;
    divider.addEventListener("pointerdown", event => {
        if (event.button !== 0 || !event.isPrimary) return;
        divider.focus({ preventScroll: true });
        divider.setPointerCapture(event.pointerId);
        drag = { id: event.pointerId, x: event.clientX, share: sidebarShare };
        divider.dataset.dragging = "";
    });
    divider.addEventListener("pointermove", event => {
        if (event.pointerId === drag?.id && layout.clientWidth) {
            resize(drag.share + (event.clientX - drag.x) / layout.clientWidth * 100);
        }
    });
    divider.addEventListener("lostpointercapture", event => {
        if (event.pointerId !== drag?.id) return;
        drag = undefined;
        delete divider.dataset.dragging;
    });
    divider.addEventListener("keydown", event => {
        const sizes = {
            ArrowLeft: sidebarShare - 3,
            ArrowRight: sidebarShare + 3,
            Home: minSidebarShare,
            End: maxSidebarShare,
        };
        if (!Object.hasOwn(sizes, event.key)) return;
        event.preventDefault();
        resize(sizes[event.key]);
    });
    divider.addEventListener("dblclick", () => resize(defaultSidebarShare));
    resize(sidebarShare);
    return divider;
}

export function trailNumberField(number, open) {
    const form = node("form", null, "trail-number-form");
    const input = node("input");
    input.type = "text";
    input.inputMode = "numeric";
    input.value = String(number);
    input.setAttribute("aria-label", "Trail number");
    input.title = "Enter a trail number, then press Enter";
    input.size = Math.max(3, input.value.length);
    input.addEventListener("input", () => input.setCustomValidity(""));
    form.append(node("span", "#"), input);
    form.addEventListener("submit", event => {
        event.preventDefault();
        const value = input.value.trim().replace(/^#/, "");
        const next = Number(value);
        if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(next) || next < 1) {
            input.setCustomValidity("Enter a positive whole trail number.");
            input.reportValidity();
            return;
        }
        open(next);
    });
    return form;
}

export function renderTrail(target, { detail, repository }, { get, back, fixFinding, fixOpenFindings, openSession, initialChange, initialFindingsStatus, openTrail }) {
    const root = node("article", null, "trail-detail");
    const header = node("div", null, "trail-header");
    const crumbs = node("div", null, "trail-bar trail-crumbs");
    const path = node("div", null, "trail-meta");
    path.append(button("← Trails", back), node("span", "/", "muted"),
        openTrail ? trailNumberField(detail.number, openTrail) : node("span", `#${detail.number}`, "muted"));
    const changeCrumb = node("span", null, "muted");
    path.append(changeCrumb);
    crumbs.append(path);
    const trailTitle = /^ulid:[0-9a-hjkmnp-tv-z]{26}$/i.test(detail.title ?? "")
        ? `Trail #${detail.number}` : detail.title || `Trail #${detail.number}`;
    const title = node("h2", trailTitle);
    const web = entireExternalLink(detail.url, "Open trail in Entire");
    if (web) title.append(web);
    const meta = node("div");
    const stopMetadata = renderTrailMetadata(meta, detail, get);
    header.append(crumbs, title, meta);

    const layout = node("div", null, "trail-layout");
    const sidebar = node("aside", null, "trail-sidebar");
    sidebar.id = "trail-sidebar";
    const body = typeof detail.body === "string" ? detail.body.trim() : "";
    const changes = rows(detail.changes).filter(change => numbered(change) && typeof change.repository === "string" && change.repository);
    const groups = new Map();
    for (const change of changes) {
        if (!groups.has(change.repository)) groups.set(change.repository, []);
        groups.get(change.repository).push(change);
    }
    const panel = node("section", null, "trail-change-pane");
    panel.id = "trail-content-pane";
    layout.append(sidebar, resizeDivider(layout, sidebar), panel);
    root.append(header, layout);
    target.replaceChildren(root);
    const changeButtons = new Map();
    let stopChange;
    let descriptionButton;
    let descriptionView;
    function showDescription(focus = false) {
        stopChange?.();
        stopChange = undefined;
        changeCrumb.textContent = "/ Description";
        descriptionButton.setAttribute("aria-current", "true");
        for (const control of changeButtons.values()) control.removeAttribute("aria-current");
        if (!descriptionView) {
            descriptionView = node("article", null, "trail-description-view");
            const heading = node("h3", "Description");
            heading.tabIndex = -1;
            const markdown = node("div", null, "trail-markdown");
            markdown.innerHTML = renderMarkdown(body);
            descriptionView.append(heading, markdown);
        }
        panel.replaceChildren(descriptionView);
        if (focus) descriptionView.firstElementChild.focus();
    }

    if (body) {
        const description = node("section");
        const excerpt = body.replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ");
        descriptionButton = button(null, () => showDescription(true), "trail-description");
        descriptionButton.setAttribute("aria-controls", panel.id);
        descriptionButton.append(node("strong", "Description"),
            node("span", excerpt.length > 240 ? `${excerpt.slice(0, 237)}...` : excerpt, "trail-description-excerpt muted"));
        description.append(descriptionButton);
        sidebar.append(description);
    }

    function select(change) {
        stopChange?.();
        descriptionButton?.removeAttribute("aria-current");
        changeCrumb.textContent = `/ Changes / #${change.number}`;
        for (const [value, control] of changeButtons) {
            if (value === change) control.setAttribute("aria-current", "true");
            else control.removeAttribute("aria-current");
        }
        const bar = node("div", null, "trail-bar");
        const identity = node("div", null, "trail-meta");
        identity.append(node("strong", change.repository), node("span", `#${change.number}`, "muted"));
        bar.append(identity);
        const branch = node("div", null, "trail-branch trail-card");
        branch.append(node("code", change.branch || "Branch unavailable"), node("span", "→", "muted"), node("code", change.base || "Base unavailable"));
        const branchStatus = change.status ? badge(changeStatus(change)) : null;
        if (branchStatus) branch.append(branchStatus);
        const changeLink = link("View changes", changeDiffUrl(change.url));
        if (changeLink) {
            changeLink.classList.add("trail-view-changes");
            changeLink.setAttribute("aria-label", "View changes on Entire.com (opens in a new tab)");
            branch.append(changeLink);
        }
        const activity = node("section", null, "trail-activity");
        const sessions = node("section", null, "trail-sessions");
        const memories = node("section", null, "trail-memories");
        const findings = node("section", null, "trail-findings");
        const reviews = reviewCards(change);
        const readiness = node("div");
        readiness.append(mergeCard(change));
        panel.replaceChildren(bar, branch, ...(reviews ? [reviews] : []), readiness, findings, sessions, memories, activity);
        const jurisdiction = detail.project?.jurisdiction;
        const readinessRequest = new AbortController();
        if (change.status === "open" && change.repositoryId && jurisdiction) {
            get("change-mergeability", { id: change.number, repositoryId: change.repositoryId, jurisdiction },
                { signal: readinessRequest.signal }).then(changeReadiness => {
                if (!readinessRequest.signal.aborted) {
                    change.ready_for_review = changeReadiness.ready_for_review;
                    if (branchStatus) {
                        branchStatus.textContent = label(changeStatus(change));
                        branchStatus.dataset.state = changeStatus(change);
                    }
                    const sidebarStatus = changeButtons.get(change)?.querySelector(".trail-badge");
                    if (sidebarStatus) {
                        sidebarStatus.textContent = label(changeStatus(change));
                        sidebarStatus.dataset.state = changeStatus(change);
                    }
                    readiness.replaceChildren(mergeCard({ ...change, mergeability: changeReadiness }));
                }
            }).catch(error => {
                if (!readinessRequest.signal.aborted) {
                    readiness.append(node("p", `Could not refresh merge readiness: ${error.message}`, "muted"));
                }
            });
        }
        const project = detail.project?.reference;
        const stopFindings = renderFindings(findings, change, jurisdiction, get, fixFinding,
            () => fixOpenFindings(`${project?.forge}/${project?.project}`, change), initialFindingsStatus);
        const stopSessions = renderChangeSessions(sessions, change, get, openSession);
        const stopMemories = renderMemories(memories, change, jurisdiction, get);
        const stopActivity = renderActivity(activity, change, get);
        stopChange = () => { readinessRequest.abort(); stopFindings(); stopSessions(); stopMemories(); stopActivity(); };
    }
    for (const [repo, entries] of groups) {
        const group = node("section");
        group.append(node("h3", repo));
        for (const change of entries) {
            const control = button(null, () => select(change), "trail-change");
            const text = node("span");
            text.append(node("code", change.branch || change.title || `Change #${change.number}`),
                node("span", `#${change.number}`, "muted"));
            control.append(text);
            if (change.status) control.append(badge(changeStatus(change)));
            group.append(control);
            changeButtons.set(change, control);
        }
        sidebar.append(group);
    }
    const timeline = node("section", null, "trail-timeline");
    sidebar.append(timeline);
    const stopTimeline = renderTrailTimeline(timeline, detail, get);
    const first = changes.find(change => change.number === initialChange?.number && change.repository === initialChange.repository)
        || changes.find(change => change.repository === repository) || changes[0];
    if (first) select(first);
    else if (body) showDescription();
    else panel.append(node("p", "No changes are attached to this trail.", "muted"));
    return () => { stopMetadata(); stopChange?.(); stopTimeline(); };
}

