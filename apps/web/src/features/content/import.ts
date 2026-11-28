import DOMPurify from "dompurify";
import { marked } from "marked";
import JSZip from "jszip";
import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import type { AppLocale } from "../../i18n/types";

export function safeHtml(html: string, locale: AppLocale = getActiveLocale()) {
  const sanitized=DOMPurify.sanitize(html, {
    FORBID_TAGS:["style","iframe","form","input","button","textarea","select","option","video","audio","svg","object","embed","link","meta","base","picture","source"],
    FORBID_ATTR:["srcset"],ADD_ATTR:["style","data-src"],ALLOW_DATA_ATTR:false,
  });
  const doc=new DOMParser().parseFromString(sanitized,"text/html");
  for(const element of doc.querySelectorAll('[style]')){
    const rules=(element.getAttribute('style')??'').split(';').map(rule=>rule.trim()).filter(rule=>/^(?:text-align\s*:\s*(?:left|right|center|justify)|font-weight\s*:\s*(?:bold|normal|[1-9]00)|font-style\s*:\s*(?:italic|normal)|text-decoration\s*:\s*(?:underline|line-through)|white-space\s*:\s*(?:pre-wrap|normal))$/i.test(rule));
    element.removeAttribute('style');if(rules.length)element.setAttribute('style',rules.join(';'));
  }
  for(const image of doc.querySelectorAll('img')){
    const source=image.getAttribute('data-src')||image.getAttribute('src')||'';
    if(!/^\/api\/v1\/articles\/assets\/[0-9a-f-]{36}$/i.test(source)&&!/^data:image\/(?:png|jpeg|webp);base64,/i.test(source)){
      image.setAttribute('data-src',source);image.removeAttribute('src');if(!image.getAttribute('alt'))image.setAttribute('alt', translate(locale, "content.import.pendingImageAlt"));
    }
  }
  return doc.body.innerHTML;
}

export async function importArticle(file: File, locale: AppLocale = getActiveLocale()): Promise<string> {
  if (file.size > 25 * 1024 * 1024) throw new Error(translate(locale, "content.import.fileTooLarge"));
  if (/\.zip$/i.test(file.name)) {
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files).filter((x) => !x.dir);
    if (entries.length > 100) throw new Error(translate(locale, "content.import.zipTooManyFiles"));
    // JSZip 提供其路径清理之前的原始名称，便于自行检查。
    // JSZip exposes original names before its own path cleanup.
    for (const entry of entries) {
      const original =
        (entry as typeof entry & { unsafeOriginalName?: string })
          .unsafeOriginalName ?? entry.name;
      if (original.startsWith("/") || original.split(/[\\/]/).includes(".."))
        throw new Error(translate(locale, "content.import.zipUnsafePath"));
    }
    const sources = entries.filter((x) =>
      /\.(html?|md|markdown)$/i.test(x.name),
    );
    if (sources.length !== 1)
      throw new Error(translate(locale, "content.import.zipSingleBodyRequired"));
    let total = 0;
    const data = new Map<string, Uint8Array>();
    for (const entry of entries) {
      const size = (
        entry as unknown as { _data?: { uncompressedSize?: number } }
      )._data?.uncompressedSize;
      if (
        size === undefined ||
        size > 25 * 1024 * 1024 ||
        total + size > 40 * 1024 * 1024
      )
        throw new Error(translate(locale, "content.import.zipSizeExceeded"));
      total += size;
      data.set(entry.name, await entry.async("uint8array"));
    }
    const source = sources[0];
    const text = new TextDecoder().decode(data.get(source.name));
    const html = /\.html?$/i.test(source.name)
      ? text
      : await marked.parse(text);
    const doc = new DOMParser().parseFromString(safeHtml(html, locale), "text/html");
    for (const image of doc.querySelectorAll("img")) {
      const path = new URL(
        image.getAttribute("src") || image.getAttribute("data-src") || "",
        `https://import.invalid/${source.name}`,
      ).pathname.slice(1);
      const bytes = data.get(decodeURIComponent(path));
      if (!bytes) continue;
      if (!/\.(png|jpe?g|webp)$/i.test(path))
        throw new Error(translate(locale, "content.import.zipUnsupportedImage"));
      const chunks: string[] = [];
      for (let i = 0; i < bytes.length; i += 0x8000) {
        chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
      }
      image.removeAttribute("data-src");
      image.src = `data:image/${/\.png$/i.test(path) ? "png" : /\.webp$/i.test(path) ? "webp" : "jpeg"};base64,${btoa(chunks.join(""))}`;
    }
    return safeHtml(doc.body.innerHTML, locale);
  }
  if (!/\.(html?|md|markdown)$/i.test(file.name))
    throw new Error(translate(locale, "content.import.unsupportedFormat"));
  const text = await file.text();
  return safeHtml(
    /\.html?$/i.test(file.name) ? text : await marked.parse(text),
    locale,
  );
}
