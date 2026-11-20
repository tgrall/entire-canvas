// Port of Entire.com's change agent cards (ChangeAgents + MonitorCard): each agent's
// latest reading over its last six runs, read from the change's `agents[]` and `monitors[]`.
const SVG_NS = "http://www.w3.org/2000/svg";
const CHART_POINT_COUNT = 6;
const ACTIVE_RUNS = new Set(["queued", "running"]);
const FAILED_RUNS = new Set(["failed", "timed_out"]);
const ENDED_LABEL = { canceled: "Canceled", paused: "Paused", failed: "Failed" };
const MONITOR_RANK = { confidence: 0, risk: 1, drift: 2, security: 3, slop: 4,
    "confidence-jev": 5, "risk-jev": 6, "security-jev": 7, "slop-jev": 8 };
const STATE_LABEL = { not_run: "Not run", running: "Running", disabled: "Disabled", not_applicable: "Not applicable",
    configuration_error: "Setup error", stale: "Outdated" };
const OUTCOME_LABEL = { passed: "Passed", failed: "Failed", errored: "Run failed" };
const ICONS = {
    check: '<path d="M13.333 4.333L6 11.667L2.667 8.333" stroke-width="2"/>',
    x: '<path d="M4 12L12 4"/><path d="M4 4L12 12"/>',
    chevrons: '<path d="M12.167 13.167L8 9L3.833 13.167"/><path d="M12.167 7.331L8 3.164L3.833 7.331"/>',
    dash: '<path d="M3.833 8L12.167 8"/>',
};
const MARKER = '<path d="M5.58316 1.31636C6.16259 0.864103 6.99623 0.896933 7.53921 1.41402L11.5392 5.22359C12.5197 6.15743 11.8591 7.80952 10.505 7.80952H2.50503C1.15097 7.80952 0.490321 6.15743 1.47085 5.22359L5.47085 1.41402L5.58316 1.31636Z" stroke-width="2"/>';
const EMPTY_READING = { percent_value: null, size_value: null, boolean_value: null, rationale: null, evaluating: false };

/** Grades one reading, current or historical, against the signal's polarity. */
export function readingQuality(monitor, reading) {
    if (monitor.value_type === "boolean" && reading?.boolean_value != null) {
        const good = monitor.polarity === "lower_is_better" ? !reading.boolean_value : reading.boolean_value;
        return good ? "success" : "danger";
    }
    if (monitor.polarity === "neutral" || monitor.polarity == null) return "neutral";
    if (monitor.value_type === "percent") {
        if (reading?.percent_value == null) return "neutral";
        const adjusted = monitor.polarity === "lower_is_better" ? 100 - reading.percent_value : reading.percent_value;
        return adjusted >= 67 ? "success" : adjusted >= 34 ? "warning" : "danger";
    }
    if (monitor.value_type === "size") {
        const rank = { small: 0, medium: 1, large: 2 }[reading?.size_value];
        if (rank === undefined) return "neutral";
        const adjusted = monitor.polarity === "lower_is_better" ? 2 - rank : rank;
        return adjusted === 2 ? "success" : adjusted === 1 ? "warning" : "danger";
    }
    return "neutral";
}

const tone = quality => quality === "success" ? "success" : "warning";

/** What an agent's latest run on the change is doing, or why it has none. */
export function agentRunState(agent) {
    const run = agent.latest_run;
    if (!run) return { kind: "waiting", waitingFor: agent.waiting_for ?? "push" };
    const base = { runId: run.id, headSha: run.head_sha ?? null, createdAt: run.created_at };
    if (ACTIVE_RUNS.has(run.status)) return { kind: "reviewing", ...base };
    // A failure the reading already supersedes needs no mention.
    if (FAILED_RUNS.has(run.status) && agent.reading?.run_id !== run.id) {
        return { kind: "failed", ...base, error: run.error?.message ?? null, timedOut: run.status === "timed_out" };
    }
    if (run.status === "canceled") return { kind: "canceled", ...base, error: run.error?.message ?? null };
    return { kind: "settled", runId: run.id };
}

export function waitingNote(waitingFor) {
    if (waitingFor === "ready") return { label: "Waiting", description: "Runs when this change is marked ready for review." };
    if (waitingFor === "not_ready") return { label: "Not running", description: "Runs only on changes not ready for review, so not on this one." };
    return { label: "Waiting", description: "Runs on the next push." };
}

function displayItem(result, { verdict = false, canceledRun = null } = {}) {
    const monitor = { key: result.key, label: result.label, value_type: result.value_type, polarity: result.polarity, result, verdict };
    const historyQualities = Object.fromEntries([...(result.history ?? []), result]
        .map(item => [item.run_id, readingQuality(monitor, item)]));
    return { ...monitor, quality: readingQuality(monitor, result), historyQualities, canceledRun };
}

/** The agent's signal as the shared monitor card reads it. */
export function agentCard(agent) {
    const run = agentRunState(agent);
    const { reading, latest_run: latest } = agent;
    // The latest cancellation already has its own column.
    const history = latest?.status === "canceled"
        ? agent.history.filter(item => !(item.kind === "canceled" && item.run_id === latest.id)) : agent.history;
    const result = {
        key: agent.agent.id,
        label: agent.agent.name,
        value_type: agent.signal.value_type,
        polarity: agent.signal.polarity ?? null,
        percent_value: reading?.percent_value ?? null,
        size_value: reading?.size_value ?? null,
        boolean_value: reading?.boolean_value ?? null,
        rationale: reading?.rationale ?? null,
        trend_delta: agent.trend_delta ?? null,
        evaluating: run.kind === "reviewing",
        // A re-review is its own column beside the readings so far.
        history: [
            ...(run.kind === "reviewing" && reading ? [{ ...EMPTY_READING, run_id: run.runId, head_sha: run.headSha,
                updated_at: latest?.created_at ?? reading.updated_at, evaluating: true }] : []),
            ...history,
        ],
        run_id: reading?.run_id ?? latest?.id ?? "",
        head_sha: reading?.head_sha ?? latest?.head_sha ?? null,
        updated_at: reading?.updated_at ?? latest?.created_at ?? "",
        last_failed_attempt: run.kind === "failed"
            ? { run_id: run.runId, head_sha: run.headSha, failed_at: latest?.created_at ?? "" } : null,
        state: reading ? "evaluated" : "not_run",
        outcome: null,
    };
    const card = displayItem(result, { verdict: true,
        canceledRun: run.kind === "canceled" ? { run_id: run.runId, head_sha: run.headSha, updated_at: run.createdAt } : null });
    return { ...card, run, note: run.kind === "waiting" ? waitingNote(run.waitingFor) : null, subject: "agent" };
}

export function monitorCard(result) {
    return { ...displayItem({ ...result, polarity: result.polarity ?? null }), run: null, note: null, subject: "monitor" };
}

/** The change's agents in Entire's stable order: by name, then id. */
export function changeAgentCards(agents) {
    return agents.map(agentCard).sort((a, b) => a.label.localeCompare(b.label) || a.key.localeCompare(b.key));
}

/** Runner monitors, without inactive configuration, in Entire's fixed rank. */
export function changeMonitorCards(monitors) {
    const rank = key => MONITOR_RANK[key] ?? 100;
    return monitors.filter(result => result.state !== "disabled" && result.state !== "not_applicable")
        .map(monitorCard).sort((a, b) => rank(a.key) - rank(b.key) || a.label.localeCompare(b.label));
}

/** Pack into the fewest rows at four per row, then even out the columns. */
export function columnCount(count) {
    if (count <= 1) return 1;
    return Math.min(4, Math.max(2, Math.ceil(count / Math.ceil(count / 4))));
}

function hasValue(monitor, item) {
    if (monitor.value_type === "percent") return item.percent_value != null;
    if (monitor.value_type === "size") return item.size_value != null;
    return item.boolean_value != null;
}

/** Six columns, oldest first; an in-flight, failed or canceled latest run is pinned rightmost. */
export function chartPoints(monitor) {
    const empty = index => ({ key: `empty-${index}`, empty: true, latest: false });
    const result = monitor.result;
    if (!result) return Array.from({ length: CHART_POINT_COUNT }, (_, index) => empty(index));
    const points = [...(result.history ?? [])];
    const current = { ...result, evaluating: undefined };
    const index = points.findIndex(point => point.run_id === current.run_id);
    if (index === -1) points.push(current);
    else points[index] = current;
    const failed = result.last_failed_attempt;
    const trailing = monitor.canceledRun ? { ...monitor.canceledRun, ...EMPTY_READING, kind: "canceled" }
        : result.evaluating ? points.find(point => point.evaluating === true) ?? current
            : failed ? { run_id: failed.run_id, head_sha: failed.head_sha, updated_at: failed.failed_at, ...EMPTY_READING, kind: "failed" }
                : null;
    const byTime = (a, b) => String(a.updated_at ?? "").localeCompare(String(b.updated_at ?? ""));
    const ordered = trailing
        ? [...points.filter(point => point.run_id !== trailing.run_id).sort(byTime).slice(-(CHART_POINT_COUNT - 1)), trailing]
        : points.sort(byTime).slice(-CHART_POINT_COUNT);
    const chart = ordered.map(item => {
        const noReading = item.kind !== undefined && item.kind !== "reading";
        if (!noReading && trailing?.run_id !== item.run_id && !hasValue(monitor, item)) {
            return { key: item.run_id, empty: true, latest: false };
        }
        return { key: item.run_id, empty: false, latest: false, item,
            quality: noReading ? "neutral" : monitor.historyQualities[item.run_id] ?? "neutral" };
    });
    while (chart.length < CHART_POINT_COUNT) chart.unshift(empty(chart.length));
    const latest = chart.findLastIndex(point => !point.empty);
    if (latest !== -1) chart[latest] = { ...chart[latest], latest: true };
    return chart;
}

function formatSize(value) {
    return value === "small" ? "Low" : value === "medium" ? "Med" : value === "large" ? "High" : "—";
}

/** An agent's yes/no reading is a verdict; a runner monitor's label asks the question. */
function formatBoolean(monitor, value) {
    if (monitor.verdict && monitor.polarity !== "neutral") return value === (monitor.polarity === "higher_is_better") ? "Pass" : "Fail";
    return value ? "Yes" : "No";
}

export function readingValue(monitor, item) {
    if (monitor.value_type === "percent") return item?.percent_value == null ? "—" : `${item.percent_value}%`;
    if (monitor.value_type === "size") return formatSize(item?.size_value);
    return item?.boolean_value == null ? "—" : formatBoolean(monitor, item.boolean_value);
}

/** The card's headline value, or a hovered column's; null leaves it blank. */
export function valueDisplay(monitor, preview = null) {
    if (preview) {
        if (preview.kind && preview.kind !== "reading") return { value: ENDED_LABEL[preview.kind], tone: "muted" };
        return { value: readingValue(monitor, preview), tone: tone(monitor.historyQualities[preview.run_id] ?? "neutral") };
    }
    // A canceled or in-flight latest run leaves the head unreviewed, so an older reading isn't the verdict.
    if (monitor.canceledRun) return { value: ENDED_LABEL.canceled, tone: "muted" };
    if (monitor.result?.evaluating) return { value: "Running", tone: "muted" };
    if (!monitor.result || monitor.result.state === "not_run") return null;
    const value = readingValue(monitor, monitor.result);
    return value === "—" ? null : { value, tone: tone(monitor.quality) };
}

function stateExplanation(result) {
    if (result.state === "configuration_error") return "Check the repository’s automation setup before running again.";
    if (result.state !== "stale") return null;
    if (result.stale_reason === "config_changed") return "The automation setup changed. Run again to get an up-to-date result.";
    if (result.stale_reason === "head_moved") return "The code changed. Run again to get a result for the latest commit.";
    return "This result is out of date. Run again to get an up-to-date result.";
}

/** The badge beside the label: a failure in red, or a state the reading can't show. */
export function cardStatus(monitor) {
    const result = monitor.result;
    const failed = result?.outcome === "errored" || Boolean(result?.last_failed_attempt);
    const label = result?.state === "stale" ? "Stale" : result?.state === "configuration_error" ? "Setup error"
        : failed ? "Failed" : monitor.note?.label ?? null;
    const description = [
        monitor.note?.description,
        result && stateExplanation(result),
        result?.last_failed_attempt
            ? readingValue(monitor, result) === "—" ? "The latest attempt failed before a first reading." : "Latest attempt failed. Showing the previous reading."
            : failed ? "The run failed to produce a result." : null,
    ].filter(Boolean).join(" ");
    const state = result?.evaluating ? "Running" : monitor.canceledRun ? ENDED_LABEL.canceled
        : label ?? (result?.state === "evaluated" ? OUTCOME_LABEL[result.outcome] ?? null : STATE_LABEL[result?.state] ?? null);
    return { label, description, danger: Boolean(label) && label !== "Stale" && label !== monitor.note?.label, state };
}

function node(tag, text, cls) {
    const element = document.createElement(tag);
    if (text != null) element.textContent = text;
    if (cls) element.className = cls;
    return element;
}

function svg(viewBox, markup, cls) {
    const element = document.createElementNS(SVG_NS, "svg");
    element.setAttribute("viewBox", viewBox);
    element.setAttribute("aria-hidden", "true");
    element.setAttribute("class", cls);
    element.innerHTML = markup;
    return element;
}

const icon = (name, cls = "") => svg("0 0 16 16", ICONS[name], `trail-monitor-icon ${cls}`.trim());

function tileIcon(monitor, point) {
    if (monitor.value_type === "boolean") {
        if (point.item.boolean_value == null) return null;
        return icon(monitor.historyQualities[point.item.run_id] === "success" ? "check" : "x");
    }
    if (point.item.size_value === "small") return icon("chevrons", "is-down");
    if (point.item.size_value === "large") return icon("chevrons");
    return icon("dash");
}

function chartColumn(monitor, point, preview) {
    const filled = point.empty ? null : point;
    const columnTone = filled ? tone(filled.quality) : "success";
    const evaluating = monitor.result?.evaluating === true && filled?.latest === true;
    const kind = filled?.item.kind;
    const ended = kind === "canceled" || kind === "paused" || kind === "failed" ? kind : null;
    const shown = evaluating || ended ? null : filled;
    const column = node("div", null, "trail-monitor-column");
    column.dataset.state = ended ?? (evaluating ? "evaluating" : filled ? columnTone : "empty");
    if (filled?.latest) column.dataset.latest = "true";
    const body = node("div", null, "trail-monitor-column-body");
    if (shown && monitor.value_type === "percent") {
        const bar = node("div", null, "trail-monitor-bar");
        bar.dataset.tone = columnTone;
        bar.style.transform = `scaleY(${Math.max(0, Math.min(100, shown.item.percent_value ?? 0)) / 100})`;
        body.append(bar);
    } else if (shown) {
        const tile = node("div", null, "trail-monitor-tile");
        tile.dataset.tone = columnTone;
        tile.dataset.value = readingValue(monitor, shown.item);
        const glyph = tileIcon(monitor, shown);
        if (glyph) tile.append(glyph);
        body.append(tile);
    }
    if (evaluating) body.append(node("div", null, "trail-monitor-pulse"));
    if (ended) body.append(icon("x", "trail-monitor-ended"));
    column.append(body);
    if (filled?.latest) column.append(svg("0 0 13.0101 8.80952", MARKER, "trail-monitor-marker"));
    // An ended column still says how it ended when hovered, the way a reading previews its value.
    const item = ended ? filled.item : shown?.item ?? null;
    if (item?.rationale) column.title = item.rationale;
    column.addEventListener("pointerenter", () => preview(item));
    column.addEventListener("pointerleave", () => preview(null));
    return column;
}

/** One MonitorCard: label, status badge and value over the six-run chart. */
export function renderMonitorCard(monitor) {
    const status = cardStatus(monitor);
    const card = node("div", null, "trail-monitor-card");
    card.dataset.monitorKey = monitor.key;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", `${monitor.label} ${monitor.subject}${status.state ? `: ${status.state}` : ""}`);
    if (monitor.result?.rationale && !monitor.result.evaluating && !monitor.canceledRun) card.title = monitor.result.rationale;
    const head = node("div", null, "trail-monitor-head");
    head.append(node("p", monitor.label, "trail-monitor-label"));
    if (status.label && !monitor.result?.evaluating) {
        const badge = node("span", status.label, "trail-monitor-status");
        if (status.danger) badge.dataset.danger = "true";
        if (status.description) badge.title = status.description;
        head.append(badge);
    }
    const value = node("span", null, "trail-monitor-value");
    const showValue = preview => {
        const display = valueDisplay(monitor, preview);
        value.textContent = display?.value ?? "";
        if (display) value.dataset.tone = display.tone;
        else delete value.dataset.tone;
    };
    showValue(null);
    head.append(value);
    const chart = node("div", null, "trail-monitor-chart");
    chart.setAttribute("aria-hidden", "true");
    for (const point of chartPoints(monitor)) chart.append(chartColumn(monitor, point, showValue));
    card.addEventListener("pointerleave", () => showValue(null));
    card.append(head, chart);
    return card;
}

/** MonitorGrid: at most four per row, widening past two columns only in a wide container. */
export function renderMonitorGrid(cards) {
    const grid = node("div", null, "trail-monitor-grid");
    grid.dataset.columns = String(columnCount(cards.length));
    grid.append(...cards.map(renderMonitorCard));
    return grid;
}

/** Agent cards first, then the repository runners' monitors, as on Entire.com. */
export function renderAgentCards(target, { agents = [], monitors = [] }) {
    const groups = [changeAgentCards(agents), changeMonitorCards(monitors)].filter(cards => cards.length);
    target.replaceChildren(...groups.map(renderMonitorGrid));
    target.hidden = !groups.length;
}

const running = ({ agents = [], monitors = [] }) => agents.some(agent => ACTIVE_RUNS.has(agent.latest_run?.status))
    || monitors.some(monitor => monitor.state === "running" || monitor.evaluating === true);

/** Loads the change's agent cards and follows them while the change is open, faster while a run is in flight. */
export function loadAgentCards(target, change, jurisdiction, get, { activeDelay = 5000, idleDelay = 30000 } = {}) {
    target.hidden = true;
    if (!change.repositoryId || !jurisdiction) return () => {};
    const request = new AbortController();
    let timer;
    let rendered;
    const schedule = delay => { timer = setTimeout(refresh, delay); };
    async function refresh() {
        timer = undefined;
        if (rendered !== undefined && globalThis.document?.hidden) return schedule(idleDelay);
        try {
            const result = await get("change-agents", { id: change.number, repositoryId: change.repositoryId, jurisdiction },
                { signal: request.signal });
            if (request.signal.aborted) return;
            const snapshot = JSON.stringify([result.agents, result.monitors]);
            if (snapshot !== rendered) {
                rendered = snapshot;
                renderAgentCards(target, result);
            }
            if (result.status === "open") schedule(running(result) ? activeDelay : idleDelay);
        } catch (error) {
            if (request.signal.aborted) return;
            if (rendered !== undefined) return schedule(idleDelay);
            const retry = node("button", "Retry");
            retry.type = "button";
            retry.addEventListener("click", () => { target.hidden = true; refresh(); });
            const message = node("p", `Could not load agents: ${error.message} `, "muted");
            message.append(retry);
            target.replaceChildren(message);
            target.hidden = false;
        }
    }
    refresh();
    return () => { request.abort(); clearTimeout(timer); };
}
