const fieldLabels = { title: "title", body: "description", type: "type", priority: "priority", assignees: "assignees", repoIds: "repositories", metadata: "metadata" };
const words = value => typeof value === "string" ? value.replace(/[_-]/g, " ") : "";

export function timelineTitle(event) {
    switch (event.kind) {
        case "trail_updated": {
            const fields = Array.isArray(event.fields) ? event.fields.filter(field => typeof field === "string") : [];
            return fields.length ? `Updated ${fields.map(field => fieldLabels[field] || field).join(", ")}` : "Trail updated";
        }
        case "trail_created": return "Trail created";
        case "trail_status_changed": return `Status set to ${words(event.toStatus ?? event.to_status) || "unknown"}`;
        case "change_added":
        case "change_removed": {
            const change = [event.repository, event.branch].filter(Boolean).join("/");
            return `${event.kind === "change_added" ? "Added" : "Removed"} change${change ? ` ${change}` : ""}`;
        }
        case "comment": return event.isReply || event.is_reply ? "Replied to a comment" : "Commented";
        case "review_posted": return "Review posted";
        case "finding_resolved": return "Resolved a finding";
        case "finding_dismissed": return "Dismissed a finding";
        case "approval": return ({ approved: "Approved", changes_requested: "Changes requested" })[event.approvalStatus] || "Review pending";
        default: {
            if (typeof event.title === "string" && event.title) return event.title;
            const title = words(event.kind);
            return title ? title[0].toUpperCase() + title.slice(1) : "Activity";
        }
    }
}

export function timelineDay(time) {
    const day = time.getDate();
    const suffix = day % 100 >= 11 && day % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" })[day % 10] || "th";
    return `${time.toLocaleDateString("en-GB", { weekday: "long" })} ${day}${suffix} ${time.toLocaleDateString("en-GB", { month: "long", year: "numeric" })}`;
}

export function timelineAvatar(value) {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value);
        return url.protocol === "https:" && url.hostname === "avatars.githubusercontent.com" && !url.username && !url.password && !url.port
            ? url.href : null;
    } catch { return null; }
}
