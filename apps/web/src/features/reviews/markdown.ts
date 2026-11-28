import DOMPurify from "dompurify";
import { marked, Renderer } from "marked";
import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import type { AppLocale } from "../../i18n/types";
import { highlightSanitizedCodeHtml } from "../content/code-highlighting";

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** Render prose without scripts, embedded documents or cross-content asset requests. */
export function reviewMarkdownToHtml(markdown: string, locale: AppLocale = getActiveLocale()): string {
  const renderer = new Renderer();
  const checkboxDone = escapeHtmlAttribute(translate(locale, "notes.reviews.markdown.checkboxDone"));
  const checkboxTodo = escapeHtmlAttribute(translate(locale, "notes.reviews.markdown.checkboxTodo"));
  renderer.checkbox = ({ checked }) => checked
    ? `<span aria-label="${checkboxDone}">☑</span> `
    : `<span aria-label="${checkboxTodo}">☐</span> `;
  const html = DOMPurify.sanitize(marked.parse(markdown, {
    async: false,
    gfm: true,
    renderer,
  }), {
    FORBID_TAGS: ["style", "iframe", "form", "input", "button", "textarea", "select", "video", "audio", "svg", "object", "embed", "link", "meta", "base"],
    FORBID_ATTR: ["style", "srcset"],
    ALLOW_DATA_ATTR: false,
  });
  const document = new DOMParser().parseFromString(html, "text/html");
  const fallbackImageLabel = translate(locale, "notes.reviews.markdown.imageFallback");
  // Long-form reviews do not reuse private article/vault assets or load remote images.
  // Keep image destinations as explicit links rather than issuing background requests.
  for (const image of document.querySelectorAll("img")) {
    const source = image.getAttribute("src") ?? "";
    const label = image.getAttribute("alt") || fallbackImageLabel;
    if (source.startsWith("https://")) {
      const link = document.createElement("a");
      link.href = source;
      link.textContent = label;
      image.replaceWith(link);
    } else image.replaceWith(document.createTextNode(label));
  }
  for (const link of document.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href) && !href.startsWith("#")) link.removeAttribute("href");
    link.setAttribute("rel", "noreferrer noopener");
  }
  return highlightSanitizedCodeHtml(document.body.innerHTML, locale);
}
