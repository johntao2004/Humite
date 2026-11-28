import type { AppLocale } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import { createApiRequestError } from "./errors";

interface UploadedResource { id: string; status: string }

interface BinaryUploadOptions<T extends UploadedResource> {
  file: File;
  csrfToken: string;
  onProgress: (progress: number) => void;
  expectedResponse: { id: string; statuses: readonly T["status"][] };
  locale?: AppLocale;
  messages: {
    failed: string;
    interrupted: string;
    invalidResponse: string;
    aborted?: string;
  };
}

export function uploadBinary<T extends UploadedResource>(
  path: string,
  { file, csrfToken, onProgress, expectedResponse, locale, messages }: BinaryUploadOptions<T>,
): Promise<T> {
  const activeLocale = locale ?? getActiveLocale();
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", path);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.setRequestHeader("X-XSRF-TOKEN", csrfToken);
    xhr.setRequestHeader("X-Humite-Locale", activeLocale);
    xhr.upload.addEventListener("progress", event => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.round((event.loaded / event.total) * 100));
    });
    xhr.addEventListener("load", () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(uploadFailure(xhr, messages.failed, activeLocale));
        return;
      }
      try {
        const resource = JSON.parse(xhr.responseText) as Partial<UploadedResource> | null;
        if (!resource || resource.id !== expectedResponse.id || typeof resource.status !== "string"
          || !expectedResponse.statuses.includes(resource.status)) {
          reject(new Error(messages.invalidResponse));
          return;
        }
        resolve(resource as T);
      } catch {
        reject(new Error(messages.invalidResponse));
      }
    });
    xhr.addEventListener("error", () => reject(new Error(messages.interrupted)));
    xhr.addEventListener("abort", () => reject(new Error(messages.aborted ?? translate(activeLocale, "errors.uploadAborted"))));
    xhr.send(file);
  });
}

function uploadFailure(xhr: XMLHttpRequest, fallbackMessage: string, locale: AppLocale) {
  let payload: unknown;
  try {
    payload = JSON.parse(xhr.responseText);
  } catch {
    payload = undefined;
  }
  return createApiRequestError(xhr.status, payload, {
    requestId: xhr.getResponseHeader("X-Request-ID"),
    fallbackMessage,
    locale,
  });
}
