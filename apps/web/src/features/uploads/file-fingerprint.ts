import { getActiveLocale } from "../../i18n/active-locale";
import { translate } from "../../i18n/messages";
import { hashFileChunks } from "./file-fingerprint-core";

export async function fileFingerprint(file: File, onProgress: (progress: number) => void, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  if (typeof Worker === "undefined") return hashFileChunks(file, onProgress, signal);
  const worker = new Worker(new URL("./file-fingerprint.worker.ts", import.meta.url), { type: "module" });
  let abort: (() => void) | undefined;
  try {
    return await new Promise<string>((resolve, reject) => {
      abort = () => reject(new DOMException(translate(getActiveLocale(), "errors.fingerprintAborted"), "AbortError"));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      worker.onmessage = (event: MessageEvent<{ fingerprint?: string; progress?: number; error?: string; errorCode?: string }>) => {
        if (event.data.errorCode) reject(new Error(translate(getActiveLocale(), "errors.fingerprintFailed")));
        else if (event.data.error) reject(new Error(event.data.error));
        else if (event.data.fingerprint) resolve(event.data.fingerprint);
        else if (event.data.progress !== undefined) onProgress(event.data.progress);
      };
      worker.onerror = () => reject(new Error(translate(getActiveLocale(), "errors.fingerprintFailed")));
      worker.postMessage({ file });
    });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
    worker.terminate();
  }
}
