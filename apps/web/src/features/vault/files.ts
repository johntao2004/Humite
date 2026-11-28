import { randomId } from "../../utils/random-id";
import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import JSZip from "jszip";
import DOMPurify from "dompurify";
import {
  CHUNK_SIZE,
  chunkAad,
  fileKey,
  seal,
  open,
  sealJson,
  openJson,
} from "./crypto";
import { vaultApi, type VaultObject } from "./api";
import { emptyReading, type ReadingState } from "../content/api";
export interface Manifest {
  version: 1;
  title: string;
  format: "EPUB" | "PDF";
  size: number;
  chunks: number;
}
export interface UnlockedObject extends VaultObject {
  metadata: Manifest;
  reading: ReadingState;
}
export async function importVaultFile(
  file: File,
  master: Uint8Array,
  onProgress: (n: number) => void,
  signal: AbortSignal,
) {
  if (
    !/\.(epub|pdf)$/i.test(file.name) ||
    file.size === 0 ||
    file.size > 100 * 1024 * 1024
  )
    throw new Error(translate(getActiveLocale(), "vault.files.invalidFileSelection"));
  const format = /\.pdf$/i.test(file.name) ? "PDF" : "EPUB";
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
  if (
    (format === "PDF" && new TextDecoder().decode(head) !== "%PDF-") ||
    (format === "EPUB" && (head[0] !== 80 || head[1] !== 75))
  )
    throw new Error(translate(getActiveLocale(), "vault.files.formatMismatch"));
  const id = randomId(),
    chunks = Math.ceil(file.size / CHUNK_SIZE);
  const metadata: Manifest = {
    version: 1,
    title: file.name.replace(/\.[^.]+$/, ""),
    format,
    size: file.size,
    chunks,
  };
  const derived = await fileKey(master, id);
  try {
    signal.throwIfAborted();
    await vaultApi.create(
      id,
      await sealJson(master, metadata, `manifest:${id}`),
      await sealJson(master, emptyReading(), `state:${id}`),
      chunks,
    );
    for (let index = 0; index < chunks; index++) {
      signal.throwIfAborted();
      const plain = new Uint8Array(
        await file
          .slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE)
          .arrayBuffer(),
      );
      try {
        const bytes = await seal(
          derived,
          plain,
          chunkAad(id, index, chunks, file.size),
        );
        signal.throwIfAborted();
        await vaultApi.chunk(id, index, bytes);
      } finally {
        plain.fill(0);
      }
      onProgress((index + 1) / chunks);
    }
  } catch (error) {
    await vaultApi.remove(id).catch(() => undefined);
    throw error;
  } finally {
    derived.fill(0);
  }
}
export async function unlockObjects(master: Uint8Array) {
  return Promise.all(
    (await vaultApi.list()).map(async (x) => {
      const metadata = await openJson<Manifest>(
        master,
        x.manifest,
        `manifest:${x.id}`,
      );
      if (
        metadata.version !== 1 ||
        !["EPUB", "PDF"].includes(metadata.format) ||
        metadata.size < 1 ||
        metadata.size > 100 * 1024 * 1024 ||
        metadata.chunks !== Math.ceil(metadata.size / CHUNK_SIZE) ||
        metadata.chunks !== x.chunk_count
      )
        throw new Error(translate(getActiveLocale(), "vault.files.invalidManifest"));
      return {
        ...x,
        metadata,
        reading: await openJson<ReadingState>(master, x.state, `state:${x.id}`),
      };
    }),
  );
}
export async function decryptChunk(
  item: UnlockedObject,
  master: Uint8Array,
  index: number,
  signal: AbortSignal,
) {
  const response = await fetch(
    `/api/v1/vault/objects/${item.id}/chunks/${index}`,
    { credentials: "include", cache: "no-store", signal },
  );
  if (!response.ok) {
    if (response.status === 403 || response.status === 409)
      window.dispatchEvent(new Event("humite:vault-access-required"));
    if (response.status === 401)
      window.dispatchEvent(new Event("humite:session-expired"));
    throw new Error(translate(getActiveLocale(), "vault.files.chunkReadFailed"));
  }
  const encryptedBytes = new Uint8Array(await response.arrayBuffer());
  const derived = await fileKey(master, item.id);
  try {
    const plain = await open(
      derived,
      encryptedBytes,
      chunkAad(item.id, index, item.metadata.chunks, item.metadata.size),
    );
    const expected = Math.min(
      CHUNK_SIZE,
      item.metadata.size - index * CHUNK_SIZE,
    );
    if (plain.length !== expected) throw new Error(translate(getActiveLocale(), "vault.files.chunkLengthMismatch"));
    return plain;
  } finally {
    derived.fill(0);
  }
}
export async function decryptFile(
  item: UnlockedObject,
  master: Uint8Array,
  signal: AbortSignal,
) {
  const bytes = new Uint8Array(item.metadata.size);
  try {
    for (let index = 0; index < item.metadata.chunks; index++) {
      const part = await decryptChunk(item, master, index, signal);
      bytes.set(part, index * CHUNK_SIZE);
      part.fill(0);
    }
    return bytes;
  } catch (error) {
    bytes.fill(0);
    throw error;
  }
}
const MAX_EPUB_ENTRIES = 5000;
const MAX_EPUB_ENTRY_BYTES = 20 * 1024 * 1024;
const MAX_EPUB_EXPANDED_BYTES = 200 * 1024 * 1024;

interface ZipInternalStream {
  on(event: "data", callback: (chunk: Uint8Array) => void): ZipInternalStream;
  on(event: "end", callback: () => void): ZipInternalStream;
  on(event: "error", callback: (error: unknown) => void): ZipInternalStream;
  pause(): ZipInternalStream;
  resume(): ZipInternalStream;
}

function getInternalStream(entry: JSZip.JSZipObject): ZipInternalStream | null {
  const candidate = entry as JSZip.JSZipObject & {
    internalStream?: (type: "uint8array") => ZipInternalStream;
  };
  return typeof candidate.internalStream === "function"
    ? candidate.internalStream("uint8array")
    : null;
}

async function readZipEntryBounded(
  entry: JSZip.JSZipObject,
  retainBytes: boolean,
  totalExpanded: { value: number },
): Promise<Uint8Array | null> {
  const stream = getInternalStream(entry);
  if (!stream) {
    const bytes = await entry.async("uint8array");
    totalExpanded.value += bytes.byteLength;
    if (
      bytes.byteLength > MAX_EPUB_ENTRY_BYTES ||
      totalExpanded.value > MAX_EPUB_EXPANDED_BYTES
    ) {
      throw new Error(translate(getActiveLocale(), "vault.files.epubSizeExceeded"));
    }
    return retainBytes ? bytes : null;
  }

  return new Promise<Uint8Array | null>((resolve, reject) => {
    const chunks: Uint8Array[] = [];
    let entryBytes = 0;
    let settled = false;
    const fail = (reason: unknown) => {
      if (settled) return;
      settled = true;
      try {
        stream.pause();
      } catch {
        // Ignore pause errors if the stream worker already terminated.
      }
      chunks.length = 0;
      reject(reason instanceof Error ? reason : new Error(translate(getActiveLocale(), "vault.files.epubDecompressFailed")));
    };
    stream.on("data", (chunk) => {
      if (settled) return;
      entryBytes += chunk.byteLength;
      totalExpanded.value += chunk.byteLength;
      if (
        entryBytes > MAX_EPUB_ENTRY_BYTES ||
        totalExpanded.value > MAX_EPUB_EXPANDED_BYTES
      ) {
        fail(new Error(translate(getActiveLocale(), "vault.files.epubSizeExceeded")));
        return;
      }
      if (retainBytes) chunks.push(chunk);
    });
    stream.on("error", fail);
    stream.on("end", () => {
      if (settled) return;
      settled = true;
      if (!retainBytes) {
        resolve(null);
        return;
      }
      const combined = new Uint8Array(entryBytes);
      let offset = 0;
      for (const chunk of chunks) {
        combined.set(chunk, offset);
        offset += chunk.byteLength;
      }
      resolve(combined);
    });
    stream.resume();
  });
}

// EPUB 内的主动内容及外部引用不得逃出加密阅读器边界。
/** EPUB's own active/external content must not escape the encrypted reader. */
export async function privateEpub(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  const entries = Object.values(zip.files).filter((x) => !x.dir);
  if (entries.length > MAX_EPUB_ENTRIES) throw new Error(translate(getActiveLocale(), "vault.files.epubTooManyEntries"));
  const totalExpanded = { value: 0 };
  const decoder = new TextDecoder();
  for (const entry of entries) {
    const isMarkup = /\.(x?html?|svg)$/i.test(entry.name);
    const extracted = await readZipEntryBounded(entry, isMarkup, totalExpanded);
    if (isMarkup && extracted) {
      const html = DOMPurify.sanitize(decoder.decode(extracted), {
        WHOLE_DOCUMENT: true,
        FORBID_TAGS: [
          "script",
          "iframe",
          "form",
          "object",
          "embed",
          "svg",
          "video",
          "audio",
          "base",
        ],
        FORBID_ATTR: ["srcset"],
      });
      const doc = new DOMParser().parseFromString(html, "text/html");
      doc.querySelectorAll("[href],[src]").forEach((el) => {
        for (const attr of ["href", "src"]) {
          const value = el.getAttribute(attr);
          if (
            value &&
            (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(value) || value.startsWith("/"))
          )
            el.removeAttribute(attr);
        }
      });
      doc
        .querySelectorAll("style,link[rel=stylesheet]")
        .forEach((el) => el.remove());
      doc
        .querySelectorAll("[style]")
        .forEach((el) => el.removeAttribute("style"));
      zip.file(entry.name, "<!DOCTYPE html>" + doc.documentElement.outerHTML);
    } else if (/\.(css|js)$/i.test(entry.name)) {
      zip.file(entry.name, "");
    }
  }
  return zip.generateAsync({ type: "uint8array" });
}
