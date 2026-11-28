import { marked, Renderer } from "marked";
import TurndownService from "turndown";
import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import type { AppLocale } from "../../i18n/types";
import { safeHtml } from "./import";

const htmlToMarkdown = new TurndownService({
  headingStyle: "atx",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  fence: "```",
  linkStyle: "inlined",
});

// Markdown has no portable table model beyond GFM's limited syntax. Keep the
// sanitized table markup so merged cells and other table structure survive.
htmlToMarkdown.keep("table");

htmlToMarkdown.addRule("article-image", {
  filter: "img",
  replacement: (_content, image) => {
    const source = image.getAttribute("src") || image.getAttribute("data-src") || "";
    if (!source) return "";

    const alt = htmlToMarkdown.escape(image.getAttribute("alt") || "");
    const safeSource = source.replace(/([<>()])/g, "\\$1");
    const destination = safeSource.includes(" ") ? `<${safeSource}>` : safeSource;
    const title = image.getAttribute("title")?.replace(/"/g, '\\"');
    const titlePart = title ? ` "${title}"` : "";

    return `![${alt}](${destination}${titlePart})`;
  },
});

// Unknown/custom wrappers should still contribute their converted children.
htmlToMarkdown.addRule("custom-element-content", {
  filter: (node) => node.localName.includes("-"),
  replacement: (content) => content,
});

// 文章策略禁止保存 <input>，任务列表的勾选状态因此会丢失；改用带无障碍标签的静态符号保存，再次编辑时还原为 [ ] / [x]。
// The article policy forbids <input>, which silently dropped task-list state; keep it as an accessible static glyph and restore [ ] / [x] when editing again.
function escapeAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function createArticleRenderer(locale: AppLocale): Renderer {
  const renderer = new Renderer();
  const doneLabel = escapeAttribute(translate(locale, "content.markdown.checkboxDone"));
  const todoLabel = escapeAttribute(translate(locale, "content.markdown.checkboxTodo"));
  renderer.checkbox = ({ checked }) => checked
    ? `<span aria-label="${doneLabel}">☑</span> `
    : `<span aria-label="${todoLabel}">☐</span> `;
  return renderer;
}

function restoreTaskMarkers(markdown: string): string {
  return markdown.replace(/^(\s*(?:[-*+]|\d+\.)\s+)([☐☑])\s+/gmu, (_match, prefix: string, glyph: string) => `${prefix}${glyph === "☑" ? "[x]" : "[ ]"} `);
}

/** Convert sanitized article HTML into editable Markdown, retaining article images. */
export function articleHtmlToMarkdown(html: string, locale: AppLocale = getActiveLocale()): string {
  return restoreTaskMarkers(htmlToMarkdown.turndown(safeHtml(html, locale)));
}

/** Render GFM Markdown and sanitize the resulting HTML using the article policy. */
export function articleMarkdownToHtml(markdown: string, locale: AppLocale = getActiveLocale()): string {
  const html = marked.parse(markdown, { async: false, gfm: true, renderer: createArticleRenderer(locale) });
  return safeHtml(html, locale);
}
