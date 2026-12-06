// 识别 EPUB 中的注释链接并在原文档或跨章节目标中提取干净的注释文本，避免跳转至文末后难以返回。
// Detects EPUB footnote/endnote links and extracts clean note text from same-section or cross-section targets.

const EPUB_OPS_NS = "http://www.idpf.org/2007/ops";
const FOOTNOTE_MARKER_PATTERN = /^(\*+|†|‡|§|\[\s*\d+\s*\]|［\s*\d+\s*］|〔\s*\d+\s*〕|\(\s*\d+\s*\)|（\s*\d+\s*）|注\s*\d+|\[\s*注\s*\d+\s*\]|[①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳]|\d{1,3})$/u;
const FOOTNOTE_CLASS_PATTERN = /\b(?:noteref|fnref|footnote|endnote|rearnote|duokan-footnote)\b/iu;
const FOOTNOTE_FRAGMENT_PATTERN = /^(?:fn|ftn|_ftn|note|footnote|endnote|rearnote|bib)[-_]?\d*$/iu;
const BACKLINK_TEXT_PATTERN = /^(?:↑|↩|↵|\^|返回(?:正文|原文)?)$/u;
const EXTERNAL_URL_PATTERN = /^(?:https?:|mailto:|tel:|javascript:|data:)/iu;

const NOTE_EPUB_TYPES = new Set(["footnote", "endnote", "rearnote", "note"]);
const NOTE_ROLES = new Set(["doc-footnote", "doc-endnote", "doc-rearnote", "doc-biblioentry", "note"]);
const REFERENCE_EPUB_TYPES = new Set(["bibliography", "biblioentry"]);
const REFERENCE_ROLES = new Set(["doc-bibliography", "doc-biblioentry"]);

function epubTypeTokens(element: Element | null): string[] {
  if (!element) return [];
  const raw = [
    element.getAttribute("epub:type") ?? "",
    element.getAttributeNS?.(EPUB_OPS_NS, "type") ?? "",
  ].join(" ").trim();
  return raw ? raw.toLowerCase().split(/\s+/u).filter(Boolean) : [];
}

function hasAnyToken(tokens: readonly string[], candidates: ReadonlySet<string>) {
  return tokens.some((token) => candidates.has(token));
}

function isInsideTocNav(element: Element) {
  let cursor: Element | null = element;
  while (cursor) {
    if (cursor.localName === "nav") return true;
    const role = (cursor.getAttribute("role") ?? "").toLowerCase();
    if (role === "doc-toc" || role === "doc-landmarks") return true;
    const types = epubTypeTokens(cursor);
    if (types.includes("toc") || types.includes("landmarks")) return true;
    cursor = cursor.parentElement;
  }
  return false;
}

function isInsideNoteBlock(element: Element) {
  let cursor: Element | null = element;
  while (cursor) {
    if (cursor.localName === "aside") return true;
    const role = (cursor.getAttribute("role") ?? "").toLowerCase();
    if (NOTE_ROLES.has(role)) return true;
    if (hasAnyToken(epubTypeTokens(cursor), NOTE_EPUB_TYPES)) return true;
    cursor = cursor.parentElement;
  }
  return false;
}

export function extractEpubFootnoteMarker(anchor: Element, fallbackLabel = ""): string {
  const text = (anchor.textContent ?? "").replace(/\s+/gu, " ").trim();
  if (text) return text;
  const ariaLabel = anchor.getAttribute("aria-label")?.trim();
  if (ariaLabel) return ariaLabel;
  const imgAlt = anchor.querySelector("img")?.getAttribute("alt")?.trim();
  if (imgAlt) return imgAlt;
  const title = anchor.getAttribute("title")?.trim();
  if (title) return title;
  return fallbackLabel;
}

export function isEpubFootnoteLinkCandidate(anchor: Element): boolean {
  const rawHref = anchor.getAttribute("href")?.trim() ?? "";
  if (!rawHref || rawHref === "#" || EXTERNAL_URL_PATTERN.test(rawHref)) return false;
  const hashIndex = rawHref.indexOf("#");
  if (hashIndex < 0 || hashIndex === rawHref.length - 1) return false;
  if (isInsideTocNav(anchor)) return false;

  const types = epubTypeTokens(anchor);
  const role = (anchor.getAttribute("role") ?? "").toLowerCase();
  if (types.includes("backlink") || role === "doc-backlink") return false;
  const text = (anchor.textContent ?? "").replace(/\s+/gu, " ").trim();
  if (BACKLINK_TEXT_PATTERN.test(text)) return false;
  if (isInsideNoteBlock(anchor)) return false;

  if (types.includes("noteref") || types.includes("biblioref") || role === "doc-noteref" || role === "doc-biblioref") {
    return true;
  }

  const classAndId = `${anchor.getAttribute("class") ?? ""} ${anchor.getAttribute("id") ?? ""}`;
  if (FOOTNOTE_CLASS_PATTERN.test(classAndId) && !/\bback/iu.test(classAndId)) {
    return true;
  }

  if (text.length <= 24 && (anchor.closest("sup") || anchor.querySelector("sup"))) {
    return true;
  }

  if (FOOTNOTE_MARKER_PATTERN.test(text)) {
    return true;
  }

  const fragment = rawHref.slice(hashIndex + 1);
  if (text.length > 0 && text.length <= 24 && FOOTNOTE_FRAGMENT_PATTERN.test(fragment)) {
    return true;
  }

  return false;
}

export interface ParsedEpubFootnoteHref {
  targetPath: string;
  fragment: string;
  normalizedHref: string;
}

export function parseEpubFootnoteHref(rawHref: string, currentSectionHref = ""): ParsedEpubFootnoteHref | null {
  const trimmed = rawHref.trim();
  if (!trimmed || trimmed === "#" || EXTERNAL_URL_PATTERN.test(trimmed)) return null;
  const hashIndex = trimmed.indexOf("#");
  if (hashIndex < 0 || hashIndex === trimmed.length - 1) return null;

  if (trimmed.startsWith("#")) {
    let fragment = trimmed.slice(1);
    try {
      fragment = decodeURIComponent(fragment);
    } catch {
      // Keep raw fragment if percent-decoding fails.
    }
    if (!fragment) return null;
    return { targetPath: "", fragment, normalizedHref: `#${fragment}` };
  }

  try {
    const baseHref = currentSectionHref.replace(/^\/+/u, "");
    const resolved = new URL(trimmed, `https://epub.local/${baseHref}`);
    let targetPath = resolved.pathname.replace(/^\/+/u, "");
    let fragment = resolved.hash.slice(1);
    try {
      targetPath = decodeURIComponent(targetPath);
    } catch {
      // Keep encoded path if decoding fails.
    }
    try {
      fragment = decodeURIComponent(fragment);
    } catch {
      // Keep raw fragment if decoding fails.
    }
    if (!fragment) return null;
    return {
      targetPath,
      fragment,
      normalizedHref: targetPath ? `${targetPath}#${fragment}` : `#${fragment}`,
    };
  } catch {
    return null;
  }
}

function findTargetElement(doc: Document, fragment: string): Element | null {
  const byId = doc.getElementById(fragment);
  if (byId) return byId;
  const escaped = typeof CSS !== "undefined" && typeof CSS.escape === "function" ? CSS.escape(fragment) : fragment.replace(/["\\]/gu, "\\$&");
  return doc.querySelector(`[id="${escaped}"], [name="${escaped}"]`);
}

function resolveNoteContainer(doc: Document, target: Element): { container: Element; explicitNote: boolean; isReference: boolean } | null {
  if (/^h[1-6]$/iu.test(target.localName)) return null;

  let cursor: Element | null = target;
  let semanticCandidate: { container: Element; explicitNote: boolean; isReference: boolean } | null = null;
  let blockCandidate: Element | null = null;

  while (cursor && cursor !== doc.body && cursor !== doc.documentElement) {
    const tag = cursor.localName.toLowerCase();
    const role = (cursor.getAttribute("role") ?? "").toLowerCase();
    const types = epubTypeTokens(cursor);
    const isRef = REFERENCE_ROLES.has(role) || hasAnyToken(types, REFERENCE_EPUB_TYPES);
    const isExplicitNote = tag === "aside" || NOTE_ROLES.has(role) || hasAnyToken(types, NOTE_EPUB_TYPES);

    if (isExplicitNote) {
      semanticCandidate = { container: cursor, explicitNote: true, isReference: isRef };
      break;
    }
    if (!blockCandidate && (tag === "li" || tag === "dd" || tag === "p")) {
      blockCandidate = cursor;
    }
    if (!blockCandidate && tag === "div" && !cursor.querySelector("h1, h2, h3")) {
      const textLength = (cursor.textContent ?? "").trim().length;
      if (textLength > 0 && textLength <= 2400) blockCandidate = cursor;
    }
    cursor = cursor.parentElement;
  }

  const chosen = semanticCandidate ?? (blockCandidate
    ? { container: blockCandidate, explicitNote: false, isReference: hasAnyToken(epubTypeTokens(blockCandidate), REFERENCE_EPUB_TYPES) || REFERENCE_ROLES.has((blockCandidate.getAttribute("role") ?? "").toLowerCase()) }
    : null);
  if (!chosen) return null;

  const container = chosen.container;
  if (container === doc.body || container === doc.documentElement || container.localName === "main") return null;
  if (!chosen.explicitNote && container.querySelector("h1, h2, section")) return null;
  return chosen;
}

function stripLeadingMarker(text: string, marker: string) {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  if (!escaped) return text;
  const stripped = text.replace(new RegExp(`^${escaped}[.:：、]?\\s*`, "u"), "").trim();
  return stripped || text;
}

export interface ExtractedEpubFootnote {
  kind: "footnote" | "reference";
  marker: string;
  paragraphs: string[];
}

export function extractEpubFootnoteContent(
  doc: Document,
  fragment: string,
  markerText: string,
): ExtractedEpubFootnote | null {
  const target = findTargetElement(doc, fragment);
  if (!target) return null;
  const resolved = resolveNoteContainer(doc, target);
  if (!resolved) return null;

  const clone = resolved.container.cloneNode(true) as Element;
  const normalizedMarker = markerText.trim();
  clone.querySelectorAll("a").forEach((link) => {
    const types = epubTypeTokens(link);
    const role = (link.getAttribute("role") ?? "").toLowerCase();
    const linkText = (link.textContent ?? "").replace(/\s+/gu, " ").trim();
    const className = link.getAttribute("class") ?? "";
    const isBacklink = types.includes("backlink")
      || role === "doc-backlink"
      || /\bback/iu.test(className)
      || BACKLINK_TEXT_PATTERN.test(linkText)
      || (Boolean(normalizedMarker) && linkText === normalizedMarker && link.getAttribute("href")?.includes("#"));
    if (isBacklink) link.remove();
  });

  const blockParagraphs = Array.from(clone.querySelectorAll("p"))
    .map((paragraph) => (paragraph.textContent ?? "").replace(/\s+/gu, " ").trim())
    .filter(Boolean);
  const rawParagraphs = blockParagraphs.length > 0
    ? blockParagraphs
    : [(clone.textContent ?? "").replace(/\s+/gu, " ").trim()].filter(Boolean);

  if (rawParagraphs.length === 0) return null;
  const totalLength = rawParagraphs.reduce((sum, item) => sum + item.length, 0);
  if (!resolved.explicitNote && totalLength > 3000) return null;

  const paragraphs = rawParagraphs.map((paragraph, index) => (
    index === 0 && normalizedMarker ? stripLeadingMarker(paragraph, normalizedMarker) : paragraph
  ));

  return {
    kind: resolved.isReference ? "reference" : "footnote",
    marker: normalizedMarker,
    paragraphs,
  };
}

export function epubFootnoteAnchorFromElement(
  anchor: HTMLElement,
  frameRect?: Pick<DOMRect, "left" | "top"> | null,
): { left: number; top: number; placement: "ABOVE" | "BELOW" } {
  const rect = anchor.getClientRects?.()[0] ?? anchor.getBoundingClientRect();
  const offsetLeft = frameRect?.left ?? 0;
  const offsetTop = frameRect?.top ?? 0;
  const left = offsetLeft + rect.left;
  const topEdge = offsetTop + rect.top;
  const bottomEdge = offsetTop + rect.bottom;
  const viewportHeight = typeof window !== "undefined" ? window.innerHeight : 800;
  const placement = viewportHeight - bottomEdge >= 220 || topEdge < 180 ? "BELOW" : "ABOVE";
  return {
    left,
    top: placement === "BELOW" ? bottomEdge + 8 : topEdge - 8,
    placement,
  };
}
