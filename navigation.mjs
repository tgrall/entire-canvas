import { checkpointId, sessionId, repositoryName, positiveNumber } from "./explorer.mjs";

const numberSchema = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const repositorySchema = { type: "string", pattern: repositoryName.source };
const changeSchema = {
    type: "object", required: ["repository", "number"], additionalProperties: false,
    properties: { repository: repositorySchema, number: numberSchema },
};
const findingStatuses = ["open", "resolved", "stale", "dismissed", "all"];
export const navigationActions = [
    { name: "open_trail", description: "Open a trail, optionally selecting a repository change.",
        properties: { number: numberSchema, change: changeSchema }, required: ["number"] },
    { name: "open_session", description: "Open a hosted session in the configured repository.",
        properties: { sessionId: { type: "string", pattern: sessionId.source } }, required: ["sessionId"] },
    { name: "open_checkpoint", description: "Open a checkpoint transcript and metadata.",
        properties: { id: { type: "string", pattern: checkpointId.source } }, required: ["id"] },
    { name: "show_findings", description: "Open a change's findings with the requested status filter.",
        properties: { repository: repositorySchema, change: numberSchema, status: { type: "string", enum: findingStatuses } },
        required: ["repository", "change", "status"] },
].map(({ properties, required, ...action }) => ({
    ...action, inputSchema: { type: "object", properties, required, additionalProperties: false },
}));

function validNumber(value) {
    return Number.isSafeInteger(value) && positiveNumber.test(String(value));
}

function validate(action, input) {
    const declaration = navigationActions.find(item => item.name === action);
    if (!declaration || !input || typeof input !== "object" || Array.isArray(input)
        || declaration.inputSchema.required.some(key => !Object.hasOwn(input, key))
        || Object.keys(input).some(key => !Object.hasOwn(declaration.inputSchema.properties, key))) {
        throw new Error("Invalid canvas navigation input.");
    }
    if (action === "open_checkpoint" && (typeof input.id !== "string" || !checkpointId.test(input.id))) {
        throw new Error("Invalid checkpoint ID.");
    }
    if (action === "open_session" && (typeof input.sessionId !== "string" || !sessionId.test(input.sessionId))) {
        throw new Error("Invalid hosted session reference.");
    }
    if (action === "open_trail" && (!validNumber(input.number) || (input.change !== undefined
        && (!input.change || !validNumber(input.change.number) || typeof input.change.repository !== "string"
            || !repositoryName.test(input.change.repository)
            || Object.keys(input.change).some(key => !["number", "repository"].includes(key)))))) {
        throw new Error("Invalid trail or change reference.");
    }
    if (action === "show_findings" && (!validNumber(input.change) || typeof input.repository !== "string"
        || !repositoryName.test(input.repository) || !findingStatuses.includes(input.status))) {
        throw new Error("Invalid findings reference or status.");
    }
}

async function openFindingCount(explorer, changes) {
    const counts = await Promise.all(changes.map(async change => {
        const ids = new Set(), cursors = new Set();
        let pageToken;
        do {
            const page = await explorer.read("change-findings", {
                repository: change.repository, id: String(change.number), status: "open",
                ...(pageToken ? { pageToken } : {}),
            });
            for (const finding of page.items) {
                if (typeof finding.id !== "string" || !finding.id) throw new Error("Entire returned an unrecognized finding.");
                ids.add(finding.id);
            }
            pageToken = page.nextPageToken;
            if (pageToken && cursors.has(pageToken)) throw new Error("Entire repeated a findings pagination token.");
            if (pageToken) cursors.add(pageToken);
        } while (pageToken);
        return ids.size;
    }));
    return counts.reduce((total, count) => total + count, 0);
}

export function createNavigation(explorer) {
    let revision = 0, command = null;
    return {
        snapshot: () => ({ revision, command }),
        async invoke(action, input) {
            validate(action, input);
            let summary, navigation = { action, ...input };
            if (action === "open_checkpoint") {
                const { metadata } = await explorer.read("checkpoint", { id: input.id });
                summary = { title: metadata.message || input.id, status: metadata.status ?? null, openFindingCount: null };
            } else if (action === "open_session") {
                const result = await explorer.read("hosted-session", { id: input.sessionId });
                summary = { title: result.displayName || input.sessionId, status: result.status ?? null, openFindingCount: null };
            } else {
                const { detail } = await explorer.read(action === "open_trail" ? "trail" : "change-trail",
                    action === "open_trail" ? { id: String(input.number) } : { id: String(input.change), repository: input.repository });
                if (!Array.isArray(detail.changes)) throw new Error("Entire returned an unrecognized trail change list.");
                const selected = action === "show_findings" ? { repository: input.repository, number: input.change } : input.change;
                const changes = selected ? detail.changes.filter(change =>
                    change.number === selected.number && change.repository === selected.repository) : detail.changes;
                if (selected && !changes.length) throw new Error("The requested change is not attached to this trail.");
                for (const change of changes) {
                    if (!validNumber(change.number) || typeof change.repository !== "string" || !repositoryName.test(change.repository)) {
                        throw new Error("Entire returned an unrecognized change reference.");
                    }
                }
                summary = {
                    title: action === "show_findings" ? `${input.repository} #${input.change} findings` : detail.title || `Trail #${detail.number}`,
                    status: action === "show_findings" ? input.status : detail.status === "closed" ? "closed" : detail.phase || detail.status || null,
                    openFindingCount: await openFindingCount(explorer, changes),
                };
                navigation = { action, number: detail.number, change: selected || undefined,
                    ...(action === "show_findings" ? { status: input.status } : {}) };
            }
            command = navigation;
            revision++;
            return summary;
        },
    };
}
