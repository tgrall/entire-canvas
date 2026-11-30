export function changeDiffUrl(changeUrl) {
    const change = typeof changeUrl === "string" && /^(https:\/\/entire\.com\/(?:gh|et)\/[\w.-]+\/-\/trails\/[1-9]\d*\/changes\/[\w.-]+\/[1-9]\d*)\/?$/.exec(changeUrl);
    return change ? `${change[1]}/diff` : null;
}

export function findingDiffUrl(changeUrl, commentId) {
    const diff = changeDiffUrl(changeUrl);
    if (!diff || typeof commentId !== "string" || !/^[0-9A-HJKMNP-TV-Z]{26}$/i.test(commentId)) return null;
    return `${diff}?${new URLSearchParams({ comment: commentId })}`;
}
