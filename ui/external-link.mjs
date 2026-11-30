export function entireRepositoryUrl(project, repository, route = "") {
    if (typeof project !== "string" || !/^(?:gh|et)\/[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(project)
        || typeof repository !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(repository)) return null;
    if (route && !/^\/(?:session\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}|trails\/[1-9]\d*|commit\/[0-9a-f]{7,64})$/i.test(route)) return null;
    return `https://entire.com/${project}/${repository}${route}`;
}

export function entireExternalLink(url, description = "Open on Entire.com") {
    if (typeof url !== "string") return null;
    try {
        if (new URL(url).origin !== "https://entire.com") return null;
    } catch {
        return null;
    }
    const link = document.createElement("a");
    link.className = "entire-external-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "↗";
    link.title = description;
    link.setAttribute("aria-label", `${description} (opens in a new tab)`);
    return link;
}
