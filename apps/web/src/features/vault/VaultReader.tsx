// 专区阅读使用本地解密内容和独立阅读状态，不接入普通书库进度接口。
// Vault reading uses locally decrypted content and independent state rather than catalog progress APIs.
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { PDFDataRangeTransport } from "pdfjs-dist";
import {
  _AntAlert as Alert,
  _AntButton as Button,
  Skeleton,
} from "../../ui/antd";
import {
  type UnlockedObject,
  decryptChunk,
  decryptFile,
  privateEpub,
} from "./files";
import { CHUNK_SIZE, sealJson } from "./crypto";
import { vaultApi } from "./api";
import { useIndependentReading } from "../content/useIndependentReading";
import { IndependentNotes } from "../content/IndependentNotes";
import { type ReadingState } from "../content/api";
import { type Annotation } from "../../domain/types";
import { tokens } from "../../theme/tokens";
import { type ReaderSelection } from "../../components/readers/types";
import { useI18n } from "../../i18n/I18nContext";
import type { MessageKey } from "../../i18n/messages";

type VaultReaderErrorState =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

function toVaultReaderError(reason: unknown, fallbackKey: MessageKey): VaultReaderErrorState {
  return reason instanceof Error && reason.message.trim()
    ? { kind: "raw", message: reason.message }
    : { kind: "key", key: fallbackKey };
}
const Epub = lazy(() => import("../../components/readers/EpubDocumentReader"));
const Pdf = lazy(() => import("../../components/readers/PdfDocumentReader"));
const noNavigation = () => {};
const theme = {
  background: tokens.color.semantic.canvas,
  foreground: tokens.color.semantic.textPrimary,
  muted: tokens.color.semantic.textSecondary,
};
export function VaultReader({
  item,
  master,
  onClose,
  onState,
}: {
  item: UnlockedObject;
  master: Uint8Array;
  onClose: () => void;
  onState: (state: ReadingState, revision: number) => void;
}) {
  const { t } = useI18n();
  const savingKey = useRef(new Uint8Array(master));
  const revision = useRef(item.revision);
  const observer = useRef(onState);
  useEffect(() => {
    observer.current = onState;
  }, [onState]);
  const save = useCallback(
    async (s: ReadingState) => {
      await vaultApi.state(
        item.id,
        await sealJson(savingKey.current, s, `state:${item.id}`),
        revision.current,
      );
      revision.current++;
      observer.current(s, revision.current);
    },
    [item.id, master],
  );
  const {
    state,
    change,
    flush,
    error: saveError,
  } = useIndependentReading(item.reading, save);
  useEffect(() => {
    const local = new Uint8Array(master);
    savingKey.current = local;
    return () => {
      void flush()
        .catch(() => undefined)
        .finally(() => local.fill(0));
    };
  }, [flush, master]);
  const [selection, setSelection] = useState<ReaderSelection | null>(null),
    [target, setTarget] = useState(item.reading.locator || undefined);
  const [url, setUrl] = useState(""),
    [range, setRange] = useState<PDFDataRangeTransport>(),
    [error, setError] = useState<VaultReaderErrorState>(null);
  useEffect(() => {
    let disposed = false,
      objectUrl = "";
    const controller = new AbortController();
    const chunks = new Map<number, Uint8Array>();
    let transport: PDFDataRangeTransport | undefined;
    const load = async () => {
      if (item.metadata.format === "EPUB") {
        const original = await decryptFile(item, master, controller.signal);
        let cleaned: Uint8Array | undefined;
        try {
          cleaned = await privateEpub(original);
          if (disposed) return;
          objectUrl = URL.createObjectURL(
            new Blob([new Uint8Array(cleaned)], {
              type: "application/epub+zip",
            }),
          );
          setUrl(objectUrl);
        } finally {
          original.fill(0);
          cleaned?.fill(0);
        }
      } else {
        const initial = await decryptChunk(item, master, 0, controller.signal);
        if (disposed) {
          initial.fill(0);
          return;
        }
        chunks.set(0, initial);
        transport = new PDFDataRangeTransport(
          item.metadata.size,
          new Uint8Array(initial),
          false,
        );
        transport.requestDataRange = (begin, end) => {
          void (async () => {
            const bytes = new Uint8Array(end - begin);
            for (
              let index = Math.floor(begin / CHUNK_SIZE);
              index < Math.ceil(end / CHUNK_SIZE);
              index++
            ) {
              let part = chunks.get(index);
              if (!part) {
                part = await decryptChunk(
                  item,
                  master,
                  index,
                  controller.signal,
                );
                chunks.set(index, part);
              }
              const from = Math.max(begin, index * CHUNK_SIZE),
                to = Math.min(end, (index + 1) * CHUNK_SIZE);
              bytes.set(
                part.subarray(
                  from - index * CHUNK_SIZE,
                  to - index * CHUNK_SIZE,
                ),
                from - begin,
              );
            }
            if (!disposed) transport?.onDataRange(begin, bytes);
            while (chunks.size > 4) {
              const oldest = chunks.keys().next().value!;
              const old=chunks.get(oldest);if(old?.byteLength)old.fill(0);
              chunks.delete(oldest);
            }
          })().catch((e) => {
            if (!disposed)
              setError(toVaultReaderError(e, "vault.reader.decryptFailed"));
          });
        };
        transport.abort = () => controller.abort();
        setRange(transport);
      }
    };
    void load().catch((e) => {
      if (!disposed) setError(toVaultReaderError(e, "vault.reader.decryptFailed"));
    });
    return () => {
      disposed = true;
      controller.abort();
      transport?.abort();
      for (const bytes of chunks.values()) if (bytes.byteLength) bytes.fill(0);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.metadata.format, item.metadata.size, master]);
  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);
  const annotations = useMemo<Annotation[]>(
    () =>
      state.annotations.map((x) => ({
        ...x,
        bookId: item.id,
        style: "HIGHLIGHT",
        color: "YELLOW",
      })),
    [item.id, state.annotations],
  );
  const position = useCallback(
    (locator: string, progress: number) =>
      change((s) => ({ ...s, locator, progress })),
    [change],
  );
  const props = {
    bookId: item.id,
    annotations,
    theme,
    fontSize: 19,
    fontFamily: tokens.typography.fontFamily.readerSans,
    readOnly: true,
    pageTurnEnabled: false,
    target,
    onSelect: setSelection,
    onPosition: position,
  };
  return (
    <div className="bk-content-stack">
      <div className="bk-content-tools">
        <Button
          onClick={() =>
            void flush()
              .then(onClose)
              .catch((e) => setError(toVaultReaderError(e, "vault.reader.decryptFailed")))
          }
        >
          {t("vault.reader.saveAndBack")}
        </Button>
        <Button onClick={() => void flush().catch((e) => setError(toVaultReaderError(e, "vault.reader.decryptFailed")))}>
          {t("vault.reader.saveProgress")}
        </Button>
      </div>
      {(errorMessage || saveError) && (
        <Alert type="error" title={errorMessage || saveError} />
      )}
      {!errorMessage && (
        <div className="bk-private-reader">
          <Suspense fallback={<Skeleton active />}>
            {item.metadata.format === "EPUB" ? (
              url ? (
                <Epub {...props} contentUrl={url} onNavigation={noNavigation} />
              ) : (
                <Skeleton active />
              )
            ) : range ? (
              <Pdf {...props} dataRange={range} />
            ) : (
              <Skeleton active />
            )}
          </Suspense>
        </div>
      )}
      <IndependentNotes
        state={state}
        change={change}
        selection={selection}
        onJump={setTarget}
      />
    </div>
  );
}
