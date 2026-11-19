export async function queueFindingPrompt(request, id, send, description) {
    if (request.method !== "POST" || request.headers["x-entire-canvas-action"] !== "fix-finding") {
        return { status: 405, body: { error: "Use the Fix me button to send a finding prompt." } };
    }

    if (typeof id !== "string" || !/^[a-zA-Z0-9]/.test(id) || id.length > 128 || /[^a-zA-Z0-9_-]/.test(id)) {
        return { status: 400, body: { error: "Invalid finding ID." } };
    }
    const summary = typeof description === "string" ? description.replace(/\s+/g, " ").trim() : "";
    const characters = Array.from(summary);
    const snippet = characters.slice(0, 50).join("").replace(/[\\`*_"\[\]<>]/g, "\\$&");
    const excerpt = snippet ? ` *"${snippet}${characters.length > 50 ? "..." : ""}"*` : "";
    await send({
        prompt: `Address Entire finding \`${id}\`${excerpt}, then mark it as resolved.`,
        mode: "enqueue",
    });
    return { status: 202, body: { queued: true } };
}

export async function queueOpenFindingsPrompt(request, { project, repository, id }, send) {
    if (request.method !== "POST" || request.headers["x-entire-canvas-action"] !== "fix-open-findings") {
        return { status: 405, body: { error: "Use the Fix open findings button to send a prompt." } };
    }
    if (!/^(gh|et)\/[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(project ?? "") ||
        !/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(repository ?? "") ||
        !/^[1-9][0-9]*$/.test(id ?? "") || !Number.isSafeInteger(Number(id))) {
        return { status: 400, body: { error: "Invalid Entire change reference." } };
    }
    await send({
        prompt: `/goal Review all current Open Entire findings for change \`${repository}/${id}\` in project \`${project}\`, including every page. Exclude stale, resolved, and dismissed findings. Fix each finding in its own commit, verify the fix, and then mark that finding as resolved in Entire. Leave any finding you cannot verify or fix open and report what blocked it.`,
        mode: "enqueue",
    });
    return { status: 202, body: { queued: true } };
}
