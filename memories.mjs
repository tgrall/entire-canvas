export async function readChangeMemories(api, repositoryId, number) {
    const root = `/api/v1/repos/${repositoryId}`;
    const change = await api(`${root}/changes/${number}`);
    if (change?.number !== Number(number) || typeof change.id !== "string") {
        throw new Error("Entire returned an unrecognized change.");
    }
    const commits = new Set(), checkpoints = new Set(), sessions = new Set();
    const terminal = ["merged", "closed"].includes(change.status);
    const base = terminal ? change.merge_base_sha || change.base_sha : change.base;
    const head = terminal ? change.head_sha : change.branch;
    const trailIds = change.status === "merged" ? [change.id] : [];
    if (!terminal && head && !base) throw new Error("The change's base branch is unavailable for memory lookup.");
    function checkSize() {
        if (commits.size + checkpoints.size + sessions.size + trailIds.length > 5000) {
            throw new Error("Trail memory membership exceeds 5000 values.");
        }
    }
    async function pages(read, append) {
        const seen = new Set();
        let token;
        do {
            const page = await read(token);
            append(page);
            token = page.nextPageToken || undefined;
            if (token && (typeof token !== "string" || seen.has(token))) {
                throw new Error("Entire returned an invalid memories pagination token.");
            }
            if (token) seen.add(token);
            if (seen.size > 10000) throw new Error("Trail memories pagination limit exceeded.");
        } while (token);
    }
    if (head && base) {
        await pages(token => {
            const params = new URLSearchParams({ ref: head, notRef: base, pageSize: "200", parseTrailers: "true" });
            if (token) params.set("pageToken", token);
            return api(`/api/v1/git/repos/${repositoryId}/commits?${params}`);
        }, page => {
            if (!Array.isArray(page.commits) || (page.nextPageToken && !page.commits.length)) {
                throw new Error("Entire returned an unrecognized commit page.");
            }
            for (const commit of page.commits) {
                if (commit.sha) commits.add(commit.sha);
                for (const match of (commit.message || "").matchAll(/^Entire-Checkpoint:\s*(\S+)/gm)) checkpoints.add(match[1]);
                for (const trailer of commit.trailers || []) {
                    if (trailer.key?.toLowerCase() === "entire-checkpoint" && trailer.value?.trim()) {
                        checkpoints.add(trailer.value.trim().split(/\s+/, 1)[0]);
                    }
                }
            }
            checkSize();
        });
        const shas = [...commits];
        for (let i = 0; i < shas.length; i += 100) {
            const batch = shas.slice(i, i + 100);
            const result = await api(`${root}/commits:resolve-rows`, { commitShas: batch });
            if (!result.rows || batch.some(sha => !result.rows[sha])) {
                throw new Error("Trail commit membership changed during memory lookup.");
            }
            const previews = Object.values(result.rows).flatMap(row => row.checkpoints || []);
            if (previews.length >= 1000) throw new Error("Trail checkpoint membership reached the batch limit.");
            for (const checkpoint of previews) {
                if (checkpoint.checkpointId) checkpoints.add(checkpoint.checkpointId);
                for (const session of checkpoint.sessions || []) {
                    if (session.sessionId) sessions.add(session.sessionId);
                }
            }
            checkSize();
        }
    }
    const items = [];
    if (commits.size || checkpoints.size || sessions.size || trailIds.length) {
        await pages(token => api(`${root}/brain/memories/queries`, {
            commits: [...commits], checkpointIds: [...checkpoints], sessionIds: [...sessions],
            trailIds, pageSize: 200, ...(token ? { pageToken: token } : {}),
        }), page => {
            if (!Array.isArray(page.items) || page.items.some(item =>
                typeof item?.factId !== "string" || typeof item.text !== "string" || typeof item.status !== "string")) {
                throw new Error("Entire returned unrecognized memories.");
            }
            items.push(...page.items.map(({ factId, text, status }) => ({ factId, text, status })));
            if (items.length > 10000) throw new Error("Trail memories exceed 10000 items.");
        });
    }
    return { items };
}
