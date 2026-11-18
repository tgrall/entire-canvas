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
