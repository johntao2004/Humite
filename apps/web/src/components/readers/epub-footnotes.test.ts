import { describe, expect, it } from "vitest";
import { extractEpubFootnoteContent, extractEpubFootnoteMarker, isEpubFootnoteLinkCandidate, parseEpubFootnoteHref } from "./epub-footnotes";

function parseXhtml(bodyHtml: string) {
  return new DOMParser().parseFromString(
    `<!doctype html><html xmlns:epub="http://www.idpf.org/2007/ops"><body>${bodyHtml}</body></html>`,
    "text/html",
  );
}

describe("epub-footnotes", () => {
  it("recognizes EPUB3 noteref, superscript markers, and Chinese footnote markers while ignoring TOC and backlinks", () => {
    const doc = parseXhtml(`
      <nav epub:type="toc"><a id="toc-link" href="ch1.xhtml#s1">1</a></nav>
      <p>正文<a id="n1" epub:type="noteref" href="#fn1">[1]</a>与<sup><a id="n2" href="notes.xhtml#fn2">2</a></sup>和<a id="n3" href="#fn3">〔3〕</a>。</p>
      <p>普通跳转<a id="chap-link" href="ch2.xhtml#sec1">参见第二章概论说明</a>，无锚点<a id="no-frag" href="notes.xhtml">[4]</a>，外链<a id="ext" href="https://example.com/#1">[5]</a>。</p>
      <aside epub:type="footnote" id="fn1"><a id="back-1" epub:type="backlink" href="#n1">↩</a>注释一内容。</aside>
    `);

    expect(isEpubFootnoteLinkCandidate(doc.getElementById("n1")!)).toBe(true);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("n2")!)).toBe(true);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("n3")!)).toBe(true);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("toc-link")!)).toBe(false);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("chap-link")!)).toBe(false);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("no-frag")!)).toBe(false);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("ext")!)).toBe(false);
    expect(isEpubFootnoteLinkCandidate(doc.getElementById("back-1")!)).toBe(false);
  });

  it("resolves same-document and relative cross-section hrefs accurately", () => {
    expect(parseEpubFootnoteHref("#fn-3", "OEBPS/Text/ch1.xhtml")).toEqual({
      targetPath: "",
      fragment: "fn-3",
      normalizedHref: "#fn-3",
    });
    expect(parseEpubFootnoteHref("../Text/notes.xhtml#n3", "OEBPS/Chapters/ch1.xhtml")).toEqual({
      targetPath: "OEBPS/Text/notes.xhtml",
      fragment: "n3",
      normalizedHref: "OEBPS/Text/notes.xhtml#n3",
    });
  });

  it("extracts multi-paragraph footnotes and strips duplicate markers and backlinks without mutating DOM", () => {
    const doc = parseXhtml(`
      <p>正文内容<a id="ref-3" href="#fn-3">[3]</a></p>
      <aside epub:type="footnote" id="fn-3">
        <p><a href="#ref-3" role="doc-backlink">[3]</a> 指一九五〇年夏季开始的土地改革。<a href="#ref-3">↩</a></p>
        <p>第二段补充说明。</p>
      </aside>
      <h2 id="chapter-2">第二章 概论</h2>
      <ol>
        <li id="bib-1" role="doc-biblioentry">[1] 毛泽东选集第五卷，北京：人民出版社，1977年。</li>
      </ol>
    `);

    expect(extractEpubFootnoteContent(doc, "fn-3", "[3]")).toEqual({
      kind: "footnote",
      marker: "[3]",
      paragraphs: ["指一九五〇年夏季开始的土地改革。", "第二段补充说明。"],
    });
    expect(doc.getElementById("fn-3")?.querySelectorAll("a")).toHaveLength(2);
    expect(extractEpubFootnoteContent(doc, "chapter-2", "2")).toBeNull();
    expect(extractEpubFootnoteContent(doc, "bib-1", "[1]")).toEqual({
      kind: "reference",
      marker: "[1]",
      paragraphs: ["毛泽东选集第五卷，北京：人民出版社，1977年。"],
    });
  });

  it("extracts fallback marker labels for icon-based footnote links", () => {
    const doc = parseXhtml(`<a id="icon-fn" href="#fn1"><img src="note.png" alt="注1" /></a>`);
    expect(extractEpubFootnoteMarker(doc.getElementById("icon-fn")!, "注释")).toBe("注1");
  });
});
