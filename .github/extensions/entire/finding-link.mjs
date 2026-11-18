export function findingDiffUrl(changeUrl, commentId) {
    const change = typeof changeUrl === "string" && /^(https:\/\/entire\.com\/(?:gh|et)\/[\w.-]+\/-\/trails\/[1-9]\d*\/changes\/[\w.-]+\/[1-9]\d*)\/?$/.exec(changeUrl);
    if (!change || typeof commentId !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(commentId)) return null;
    return `${change[1]}/diff?${new URLSearchParams({ comment: commentId })}`;
}
