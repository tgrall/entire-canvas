import markdown from "./vendor/markdown-it.mjs";

const parser = markdown({ html: false, linkify: true });
parser.validateLink = url => /^https?:\/\//i.test(url);
parser.renderer.rules.link_open = (tokens, index, options, _env, renderer) => {
    const token = tokens[index];
    token.attrSet("target", "_blank");
    token.attrSet("rel", "noopener noreferrer");
    return renderer.renderToken(tokens, index, options);
};
parser.renderer.rules.image = (tokens, index, options, env, renderer) =>
    parser.utils.escapeHtml(renderer.renderInlineAsText(tokens[index].children, options, env));

export function renderMarkdown(text) {
    return parser.render(text);
}
