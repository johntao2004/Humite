import { usePermissions } from "../auth/permissions";
// 文章列表、导入和校对抽屉共享刷新流程，管理动作由角色与服务端共同约束。
// Article listing/import/review share refresh flows, with management actions constrained by roles and the server.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { CatalogFilters } from "../components/CatalogFilters";
import { getActiveLocale } from "../i18n/active-locale";
import { createCollator } from "../i18n/format";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import { translate, type MessageKey } from "../i18n/messages";
import type { TranslationParams } from "../i18n/types";
import {
  _AntAlert as Alert,
  Form,
  Input,
  _AntProgress as Progress,
  _AntSwitch as Switch,
  Tag,
} from "../ui/antd";
import { useConfirmation } from "../ui/confirmations";
import { ActionToolbar, PageContainer, PageHeader } from "../components/PageHeader";
import { CatalogSection } from "../components/CatalogSection";
import { BookCatalogEmptyState } from "../components/BookCatalogEmptyState";
import { BookGridSkeleton } from "../components/BookGridSkeleton";
import { BookCardPresentation } from "../components/BookCardPresentation";
import { articleGridSx } from "../components/bookGrid";
import { Drawer } from "../ui/overlays";
import { Button } from "../ui/buttons";
import { Box } from "../ui/primitives";
import { tokens } from "../theme/tokens";
import { articles, type ArticleSummary, type CaptureProgress, type Draft } from "../features/content/api";
import { RequestErrorPage } from "./HttpErrorPage";
import { ArticleCoverField } from "../features/content/ArticleCoverField";
import { ArticleBodyEditor } from "../features/content/ArticleBodyEditor";
import { readArticleImage } from "../features/content/imageImport";
import { articleHtmlToMarkdown, articleMarkdownToHtml } from "../features/content/article-markdown";
import "../features/content/content.css";
const AddToArticleCollectionDialog = lazy(() => import("../features/article-collections/AddToArticleCollectionDialog").then(module => ({ default: module.AddToArticleCollectionDialog })));
const articleTags = (tags: string) => tags.split(/[,，、;；\n]/).map(tag => tag.trim()).filter(Boolean);
const MAX_BATCH_CAPTURE_URLS = 20;
function parseCaptureUrls(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of raw.split(/\s+/)) {
    const value = token.trim();
    if (!value || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}
function isValidHttpsUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}
const blank = (): Draft => ({
  title: "",
  author: "",
  sourceUrl: "",
  publishedAt: "",
  visibility: "PRIVATE",
  tags: "",
  html: "",
  coverUrl: "",
});

type ArticleErrorState =
  | { kind: "key"; key: MessageKey; params?: TranslationParams }
  | { kind: "raw"; message: string }
  | null;

class ArticleKeyError extends Error {
  readonly key: MessageKey;
  constructor(key: MessageKey) {
    super(translate(getActiveLocale(), key));
    this.key = key;
  }
}

function toArticleError(reason: unknown, fallbackKey: MessageKey): ArticleErrorState {
  if (reason instanceof ArticleKeyError) return { kind: "key", key: reason.key };
  return reason instanceof Error && reason.message.trim()
    ? { kind: "raw", message: reason.message }
    : { kind: "key", key: fallbackKey };
}

function resolveArticleError(error: ArticleErrorState, t: I18nContextValue["t"]): string {
  if (!error) return "";
  return error.kind === "raw" ? error.message : t(error.key, error.params);
}

type ImportItemStatus = "QUEUED" | "FETCHING" | "READY" | "SAVING" | "SAVED" | "ERROR";
interface ImportQueueItem {
  id: string;
  url: string;
  origin: "paste" | "submit" | "manual";
  status: ImportItemStatus;
  progress: CaptureProgress | null;
  draft: Draft | null;
  markdown: string;
  bodyDirty: boolean;
  error: ArticleErrorState;
}

function ArticleDraftFields({
  editorKey,
  draft,
  markdown,
  error,
  busy,
  onDraftChange,
  onMarkdownChange,
  onImportCover,
  onRemoveCover,
  onImportBodyImages,
}: {
  editorKey: string;
  draft: Draft;
  markdown: string;
  error: string;
  busy: boolean;
  onDraftChange: (next: Draft) => void;
  onMarkdownChange: (value: string) => void;
  onImportCover: (file: File) => Promise<void>;
  onRemoveCover: () => void;
  onImportBodyImages: (files: File[]) => Promise<string | undefined>;
}) {
  const { t } = useI18n();
  return (
    <Form component={false} layout="vertical">
      <div className="bk-content-stack">
      {error && <Alert type="error" title={error} />}
      <Form.Item label={t("content.articles.form.titleLabel")}>
        <Input
          disabled={busy}
          aria-label={t("content.articles.form.titleLabel")}
          placeholder={t("content.articles.form.titleLabel")}
          maxLength={300}
          value={draft.title}
          onChange={(e) => onDraftChange({ ...draft, title: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t("content.articles.form.authorLabel")}>
        <Input
          disabled={busy}
          aria-label={t("content.articles.form.authorLabel")}
          placeholder={t("content.articles.form.authorLabel")}
          value={draft.author}
          maxLength={300}
          onChange={(e) => onDraftChange({ ...draft, author: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t("content.articles.form.tagsLabel")}>
        <Input
          disabled={busy}
          aria-label={t("content.articles.form.tagsLabel")}
          placeholder={t("content.articles.form.tagsPlaceholder")}
          value={draft.tags}
          maxLength={1000}
          onChange={(e) => onDraftChange({ ...draft, tags: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t("content.articles.form.sourceUrlLabel")}>
        <Input
          disabled={busy}
          aria-label={t("content.articles.form.sourceUrlAriaLabel")}
          placeholder={t("content.articles.form.sourceUrlLabel")}
          value={draft.sourceUrl}
          onChange={(e) => onDraftChange({ ...draft, sourceUrl: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t("content.articles.form.publishedAtLabel")}>
        <Input
          disabled={busy}
          aria-label={t("content.articles.form.publishedAtAriaLabel")}
          placeholder={t("content.articles.form.publishedAtPlaceholder")}
          value={draft.publishedAt}
          maxLength={100}
          onChange={(e) => onDraftChange({ ...draft, publishedAt: e.target.value })}
        />
      </Form.Item>
      <Form.Item label={t("content.articles.form.allowMembersRead")} layout="horizontal">
        <Switch
          disabled={busy}
          aria-label={t("content.articles.form.allowMembersRead")}
          checked={draft.visibility === "PUBLIC"}
          onChange={(checked) =>
            onDraftChange({
              ...draft,
              visibility: checked ? "PUBLIC" : "PRIVATE",
            })
          }
        />
      </Form.Item>
      <ArticleCoverField
        readOnly={false}
        value={draft.coverUrl}
        disabled={busy}
        onImport={onImportCover}
        onRemove={onRemoveCover}
      />
      <ArticleBodyEditor
        key={editorKey}
        markdown={markdown}
        onChange={onMarkdownChange}
        disabled={busy}
        onImportImages={onImportBodyImages}
      />
      </div>
    </Form>
  );
}

export function ArticlesPage() {
  const { locale, t } = useI18n();
  const articleCollator = useMemo(
    () => createCollator(locale, { numeric: true, sensitivity: "base" }),
    [locale],
  );
  const modal = useConfirmation();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const refreshCollections = useCallback(
    () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ["article-collections"] }),
        queryClient.invalidateQueries({ queryKey: ["article-collection"] }),
      ]),
    [queryClient],
  );
  const manager = can("articles.edit");
  const [collectionArticle, setCollectionArticle] = useState<ArticleSummary | null>(null);
  const [items, setItems] = useState<ArticleSummary[]>([]),
    [loading, setLoading] = useState(true);
  const [params, setParams] = useSearchParams();
  const tag = params.get("tag") ?? "ALL";
  const sort = params.get("sort") ?? "recent";
  const updateFilter = (key: string, value: string, defaultValue: string) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (value === defaultValue) next.delete(key);
      else next.set(key, value);
      return next;
    }, { replace: true });
  };
  const [loadFailure, setLoadFailure] = useState<unknown>(null);
  const [pageError, setPageError] = useState<ArticleErrorState>(null);
  const [listBusy, setListBusy] = useState(false);

  // 已有文章的编辑抽屉状态。
  const [editId, setEditId] = useState<string | undefined>();
  const [editDraft, setEditDraft] = useState<Draft | null>(null);
  const [editMarkdown, setEditMarkdown] = useState("");
  const [editBodyDirty, setEditBodyDirty] = useState(false);
  const [editError, setEditError] = useState<ArticleErrorState>(null);
  const [editBusy, setEditBusy] = useState(false);

  // 新建/抓取队列工作台状态。
  const [importOpen, setImportOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [captureError, setCaptureError] = useState<ArticleErrorState>(null);
  const [importQueue, setImportQueue] = useState<ImportQueueItem[]>([]);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [savingQueue, setSavingQueue] = useState(false);

  const importQueueRef = useRef(importQueue);
  importQueueRef.current = importQueue;
  const queueIdRef = useRef(0);
  const fetchingRef = useRef(false);
  const importSessionRef = useRef(0);

  const nextQueueId = () => `import-item-${++queueIdRef.current}`;

  const tags = [...new Set(items.flatMap(item => articleTags(item.tags)))].sort(articleCollator.compare);
  const filteredItems = items.filter(item => tag === "ALL" || (tag === "UNTAGGED" ? articleTags(item.tags).length === 0 : articleTags(item.tags).includes(tag)))
    .sort((a, b) => {
      if (sort === "title") return articleCollator.compare(a.title, b.title);
      if (sort === "author") return articleCollator.compare(a.author, b.author) || articleCollator.compare(a.title, b.title);
      return (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    });
  const loadSeqRef = useRef(0);
  const hasLoadedRef = useRef(false);
  const loadFailureRef = useRef<unknown>(null);
  loadFailureRef.current = loadFailure;
  const lastLocaleRef = useRef(locale);

  const load = useCallback(() => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    return articles
      .list()
      .then(result => {
        if (seq !== loadSeqRef.current) return;
        hasLoadedRef.current = true;
        setItems(result);
        setLoadFailure(null);
      })
      .catch((e: unknown) => {
        if (seq !== loadSeqRef.current) return;
        hasLoadedRef.current = false;
        setLoadFailure(e);
      })
      .finally(() => {
        if (seq === loadSeqRef.current) setLoading(false);
      });
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (lastLocaleRef.current === locale) return;
    lastLocaleRef.current = locale;
    if (!hasLoadedRef.current || loadFailureRef.current !== null) {
      void load();
    }
  }, [load, locale]);

  const runListAction = async (work: () => Promise<void>) => {
    setListBusy(true);
    setPageError(null);
    try {
      await work();
    } catch (e) {
      setPageError(toArticleError(e, "content.articles.errors.actionFailed"));
    } finally {
      setListBusy(false);
    }
  };

  const prepareBody = async (html: string, sourceUrl: string) => {
    const document = new DOMParser().parseFromString(html, "text/html");
    const needsDownload = Array.from(document.images).some(image =>
      !/^\/api\/v1\/articles\/assets\/[0-9a-f-]{36}$/iu.test(image.getAttribute("src") || ""));
    return needsDownload ? (await articles.prepare(html, sourceUrl)).html : html;
  };

  const importImagesForBody = async (files: File[], currentHtml: string, sourceUrl: string) => {
    const current = new DOMParser().parseFromString(currentHtml, "text/html");
    if (current.images.length + files.length > 40) throw new ArticleKeyError("content.articles.errors.maxBodyImages");
    const images = await Promise.all(files.map((file) => readArticleImage(file, locale)));
    const container = document.createElement("div");
    for (const image of images) {
      const node = document.createElement("img");
      node.src = image.src;
      node.alt = image.alt;
      container.append(node);
    }
    const html = await prepareBody(container.innerHTML, sourceUrl);
    if (new DOMParser().parseFromString(html, "text/html").images.length !== images.length) {
      throw new ArticleKeyError("content.articles.errors.bodyImagesImportFailed");
    }
    return articleHtmlToMarkdown(html, locale);
  };

  const openExistingEdit = (value: Draft, id: string) => {
    setEditError(null);
    setEditDraft(value);
    setEditId(id);
    setEditMarkdown(articleHtmlToMarkdown(value.html, locale));
    setEditBodyDirty(false);
  };

  const closeExistingEdit = () => {
    if (editBusy) return;
    setEditDraft(null);
    setEditId(undefined);
    setEditError(null);
  };

  const resetImportWorkspace = () => {
    importSessionRef.current += 1;
    fetchingRef.current = false;
    setImportQueue([]);
    setActiveItemId(null);
    setUrl("");
    setCaptureError(null);
    setSavingQueue(false);
  };

  const closeImportDrawer = () => {
    if (savingQueue || importQueue.some(item => item.status === "FETCHING")) return;
    setImportOpen(false);
    resetImportWorkspace();
  };

  const enqueueCaptureUrls = (urls: string[], origin: "paste" | "submit") => {
    setCaptureError(null);
    const currentQueue = importQueueRef.current;
    const hadQueueBefore = currentQueue.length > 0;
    let nextQueue = [...currentQueue];
    let addedOrRetried = 0;

    for (const entry of urls) {
      const existingIndex = nextQueue.findIndex(item => item.url === entry);
      if (existingIndex >= 0) {
        const existing = nextQueue[existingIndex];
        if (existing.status === "ERROR") {
          nextQueue[existingIndex] = {
            ...existing,
            origin,
            status: "QUEUED",
            progress: null,
            error: null,
          };
          addedOrRetried++;
        }
        continue;
      }
      const unsavedCount = nextQueue.filter(item => item.status !== "SAVED").length;
      if (unsavedCount >= MAX_BATCH_CAPTURE_URLS) {
        setCaptureError({
          kind: "key",
          key: "content.articles.capture.maxUnsavedError",
          params: { max: MAX_BATCH_CAPTURE_URLS },
        });
        if (addedOrRetried === 0) return;
        break;
      }
      nextQueue = [
        ...nextQueue,
        {
          id: nextQueueId(),
          url: entry,
          origin,
          status: "QUEUED",
          progress: null,
          draft: null,
          markdown: "",
          bodyDirty: false,
          error: null,
        },
      ];
      addedOrRetried++;
    }

    if (addedOrRetried === 0) {
      setCaptureError({ kind: "key", key: "content.articles.capture.duplicateUrlError" });
      return;
    }

    setImportQueue(nextQueue);
    if (origin === "paste" || urls.length > 1 || hadQueueBefore) {
      setUrl("");
    }
  };

  const handleCapturePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pastedText = event.clipboardData.getData("text");
    const pastedUrls = parseCaptureUrls(pastedText);
    if (pastedUrls.length === 0 || !pastedUrls.every(isValidHttpsUrl)) return;
    const el = event.currentTarget;
    const replacesAll = !url.trim() || (el.selectionStart === 0 && el.selectionEnd === url.length);
    if (!replacesAll) return;
    event.preventDefault();
    enqueueCaptureUrls(pastedUrls, "paste");
  };

  const handleCaptureSubmit = () => {
    const urls = parseCaptureUrls(url);
    if (urls.length === 0) {
      setCaptureError({ kind: "key", key: "content.articles.capture.emptyUrlError" });
      return;
    }
    const invalidUrl = urls.find(item => !isValidHttpsUrl(item));
    if (invalidUrl) {
      setCaptureError({
        kind: "key",
        key: "content.articles.capture.invalidHttpsUrlError",
        params: { url: invalidUrl },
      });
      return;
    }
    enqueueCaptureUrls(urls, "submit");
  };

  // 顺序抓取队列中待读取的链接，每次抓取一个并在进度条中反馈当前阶段。
  useEffect(() => {
    if (!importOpen || fetchingRef.current) return;
    const nextIndex = importQueue.findIndex(item => item.status === "QUEUED");
    if (nextIndex < 0) return;
    const next = importQueue[nextIndex];
    const session = importSessionRef.current;
    const itemId = next.id;
    const targetUrl = next.url;
    const origin = next.origin;
    const itemNumber = nextIndex + 1;
    const itemTotal = importQueue.length;

    fetchingRef.current = true;
    setImportQueue(previous =>
      previous.map(item =>
        item.id === itemId
          ? {
              ...item,
              status: "FETCHING",
              error: null,
              progress: {
                stage: "FETCHING_PAGE",
                message: translate(getActiveLocale(), "content.articles.capture.connectingUrl", { url: targetUrl }),
                url: targetUrl,
                itemIndex: itemNumber,
                itemTotal,
                percent: 5,
              },
            }
          : item,
      ),
    );

    void (async () => {
      try {
        const captured = await articles.fetch(targetUrl, (progress) => {
          if (importSessionRef.current !== session) return;
          setImportQueue(previous =>
            previous.map(item => (item.id === itemId ? { ...item, progress } : item)),
          );
        });
        fetchingRef.current = false;
        if (importSessionRef.current !== session) return;
        setImportQueue(previous =>
          previous.map(item =>
            item.id === itemId
              ? {
                  ...item,
                  status: "READY",
                  progress: null,
                  draft: captured,
                  markdown: articleHtmlToMarkdown(captured.html, getActiveLocale()),
                  bodyDirty: false,
                  error: null,
                }
              : item,
          ),
        );
        if (origin === "submit") {
          setUrl(previous => (previous.trim() === targetUrl ? "" : previous));
        }
        setActiveItemId(previous => previous ?? itemId);
      } catch (err) {
        fetchingRef.current = false;
        if (importSessionRef.current !== session) return;
        const itemError = toArticleError(err, "content.articles.errors.actionFailed");
        setImportQueue(previous =>
          previous.map(item =>
            item.id === itemId ? { ...item, status: "ERROR", progress: null, error: itemError } : item,
          ),
        );
      }
    })();
  }, [importOpen, importQueue]);

  const addManualDraft = () => {
    setCaptureError(null);
    const unsavedCount = importQueueRef.current.filter(item => item.status !== "SAVED").length;
    if (unsavedCount >= MAX_BATCH_CAPTURE_URLS) {
      setCaptureError({
        kind: "key",
        key: "content.articles.capture.maxUnsavedError",
        params: { max: MAX_BATCH_CAPTURE_URLS },
      });
      return;
    }
    const id = nextQueueId();
    setImportQueue(previous => [
      ...previous,
      {
        id,
        url: "",
        origin: "manual",
        status: "READY",
        progress: null,
        draft: blank(),
        markdown: "",
        bodyDirty: false,
        error: null,
      },
    ]);
    setActiveItemId(id);
  };

  const retryQueueItem = (itemId: string) => {
    setCaptureError(null);
    setImportQueue(previous =>
      previous.map(item =>
        item.id === itemId ? { ...item, status: "QUEUED", error: null, progress: null } : item,
      ),
    );
  };

  const removeQueueItem = (itemId: string) => {
    const remaining = importQueueRef.current.filter(item => item.id !== itemId);
    setImportQueue(remaining);
    if (activeItemId === itemId) {
      const nextReady = remaining.find(item => item.status === "READY");
      setActiveItemId(nextReady ? nextReady.id : null);
    }
  };

  const saveSingleExisting = async () => {
    if (!editDraft || !editId) return;
    setEditBusy(true);
    setEditError(null);
    try {
      const html = !editBodyDirty ? editDraft.html : await prepareBody(articleMarkdownToHtml(editMarkdown, locale), editDraft.sourceUrl);
      await articles.save({ ...editDraft, html }, editId);
      await refreshCollections();
      setEditDraft(null);
      setEditId(undefined);
      await load();
    } catch (e) {
      setEditError(toArticleError(e, "content.articles.errors.actionFailed"));
    } finally {
      setEditBusy(false);
    }
  };

  const saveQueueItem = async (targetId: string, continueAdding: boolean) => {
    const current = importQueueRef.current.find(item => item.id === targetId);
    if (!current || !current.draft) return;
    setSavingQueue(true);
    setImportQueue(previous =>
      previous.map(item => (item.id === targetId ? { ...item, status: "SAVING", error: null } : item)),
    );
    try {
      const html = !current.bodyDirty
        ? current.draft.html
        : await prepareBody(articleMarkdownToHtml(current.markdown, locale), current.draft.sourceUrl);
      await articles.save({ ...current.draft, html }, undefined);
      setImportQueue(previous =>
        previous.map(item => (item.id === targetId ? { ...item, status: "SAVED", error: null } : item)),
      );
      await refreshCollections();
      await load();

      const nextQueue = importQueueRef.current.map(item =>
        item.id === targetId ? { ...item, status: "SAVED" as const, error: null } : item,
      );
      const nextReady = nextQueue.find(item => item.status === "READY");
      const hasPending = nextQueue.some(item => item.status === "QUEUED" || item.status === "FETCHING" || item.status === "ERROR");
      if (continueAdding) {
        if (nextReady) {
          setActiveItemId(nextReady.id);
        } else if (hasPending) {
          setActiveItemId(null);
        } else {
          resetImportWorkspace();
        }
      } else if (nextReady) {
        setActiveItemId(nextReady.id);
      } else if (hasPending) {
        setActiveItemId(null);
      } else {
        setImportOpen(false);
        resetImportWorkspace();
      }
    } catch (e) {
      const itemError = toArticleError(e, "content.articles.errors.actionFailed");
      setImportQueue(previous =>
        previous.map(item => (item.id === targetId ? { ...item, status: "READY", error: itemError } : item)),
      );
    } finally {
      setSavingQueue(false);
    }
  };

  const saveAllReady = async () => {
    const targets = importQueueRef.current.filter(item => item.status === "READY" && item.draft !== null);
    if (targets.length === 0) return;
    setSavingQueue(true);
    const savedIds = new Set<string>();
    const failedErrors = new Map<string, ArticleErrorState>();
    let firstFailedId: string | null = null;
    try {
      for (const target of targets) {
        const latest = importQueueRef.current.find(item => item.id === target.id);
        if (!latest || latest.status !== "READY" || !latest.draft) continue;
        setImportQueue(previous =>
          previous.map(item => (item.id === latest.id ? { ...item, status: "SAVING", error: null } : item)),
        );
        try {
          const html = !latest.bodyDirty
            ? latest.draft.html
            : await prepareBody(articleMarkdownToHtml(latest.markdown, locale), latest.draft.sourceUrl);
          await articles.save({ ...latest.draft, html }, undefined);
          savedIds.add(latest.id);
          setImportQueue(previous =>
            previous.map(item => (item.id === latest.id ? { ...item, status: "SAVED", error: null } : item)),
          );
        } catch (e) {
          const itemError = toArticleError(e, "content.articles.errors.actionFailed");
          firstFailedId ??= latest.id;
          failedErrors.set(latest.id, itemError);
          setImportQueue(previous =>
            previous.map(item => (item.id === latest.id ? { ...item, status: "READY", error: itemError } : item)),
          );
        }
      }
      if (savedIds.size > 0) {
        await refreshCollections();
        await load();
      }
      const remaining = importQueueRef.current.map(item => {
        if (savedIds.has(item.id)) return { ...item, status: "SAVED" as const, error: null };
        const err = failedErrors.get(item.id);
        if (err !== undefined) return { ...item, status: "READY" as const, error: err };
        return item;
      });
      if (firstFailedId) {
        setActiveItemId(firstFailedId);
      } else {
        const nextReady = remaining.find(item => item.status === "READY");
        const hasPending = remaining.some(item => item.status === "QUEUED" || item.status === "FETCHING" || item.status === "ERROR");
        if (nextReady) {
          setActiveItemId(nextReady.id);
        } else if (hasPending) {
          setActiveItemId(null);
        } else {
          setImportOpen(false);
          resetImportWorkspace();
        }
      }
    } finally {
      setSavingQueue(false);
    }
  };

  if (loadFailure !== null) return <RequestErrorPage error={loadFailure} retrying={loading} onRetry={() => { void load(); }} />;

  const editingExisting = editDraft !== null && editId !== undefined;
  const activeIndex = importQueue.findIndex(item => item.id === activeItemId && item.status === "READY" && item.draft !== null);
  const activeItem = activeIndex >= 0 ? importQueue[activeIndex] : null;
  const readyItems = importQueue.filter(item => item.status === "READY" && item.draft !== null);
  const fetchingCount = importQueue.filter(item => item.status === "QUEUED" || item.status === "FETCHING").length;
  const savedCount = importQueue.filter(item => item.status === "SAVED").length;
  const hasFetching = importQueue.some(item => item.status === "FETCHING");
  const drawerBusy = editingExisting ? editBusy : savingQueue;

  const pageErrorMessage = resolveArticleError(pageError, t);
  const editErrorMessage = resolveArticleError(editError, t);
  const captureErrorMessage = resolveArticleError(captureError, t);

  return (
    <PageContainer>
      <PageHeader title={t("content.articles.title")} />
      <div className="bk-content-stack bk-articles-content">
        {pageErrorMessage && (
          <Alert
            type="error"
            title={pageErrorMessage}
            closable
            onClose={() => setPageError(null)}
          />
        )}
        <CatalogSection
          title={t("content.articles.allTitle")}
          tools={
            <CatalogFilters
              actions={
                manager ? (
                  <Button
                    variant="contained"
                    disabled={listBusy}
                    onClick={() => {
                      setPageError(null);
                      setCaptureError(null);
                      setImportOpen(true);
                    }}
                    sx={{ whiteSpace: "nowrap" }}
                  >
                    {t("content.articles.addButton")}
                  </Button>
                ) : undefined
              }
              filter={{ label: t("content.articles.filter.tagLabel"), value: tag, onChange: value => updateFilter("tag", value, "ALL"), options: [
                { value: "ALL", label: t("content.articles.filter.allTags") }, { value: "UNTAGGED", label: t("content.articles.filter.untagged") },
                ...tags.map(value => ({ value, label: value })),
              ] }}
              sort={{ label: t("content.articles.sort.label"), value: sort, onChange: value => updateFilter("sort", value, "recent"), options: [
                { value: "recent", label: t("content.articles.sort.recent") }, { value: "title", label: t("content.articles.sort.title") }, { value: "author", label: t("content.articles.sort.author") },
              ] }}
            />
          }
        >
          {loading ? (
            <BookGridSkeleton label={t("content.articles.loadingList")} variant="article" count={6} />
          ) : filteredItems.length === 0 ? (
            <BookCatalogEmptyState
              title={tag !== "ALL" ? t("content.articles.emptyFiltered") : t("content.articles.emptyAll")}
              action={tag !== "ALL" ? <Button onClick={() => updateFilter("tag", "ALL", "ALL")}>{t("content.articles.clearFilter")}</Button> : undefined}
            />
          ) : (
            <Box component="section" aria-label={t("content.articles.listAriaLabel")} sx={articleGridSx}>
              {filteredItems.map((article) => (
                <BookCardPresentation
                  key={article.id}
                  variant="article"
                  href={`/articles/${article.id}`}
                  book={{
                    id: article.id,
                    title: article.title,
                    author: article.author,
                    coverUrl: article.cover_url || undefined,
                  }}
                  status={article.visibility === "PUBLIC" ? t("content.articles.visibility.public") : t("content.articles.visibility.private")}
                  actions={[
                    ...(can("articles.collections.edit") ? [{ label: t("content.articles.actions.addToCollection"), onClick: () => setCollectionArticle(article) }] : []),
                    ...(manager ? [
                    {
                      label: t("content.articles.actions.edit"),
                      onClick: () => void runListAction(async () => {
                        const a = await articles.get(article.id);
                        openExistingEdit({ title: a.title, author: a.author, sourceUrl: a.source_url, publishedAt: a.published_at, visibility: a.visibility, tags: a.tags, html: a.html, coverUrl: a.cover_url || "" }, a.id);
                      }),
                    },
                    {
                      label: t("content.articles.actions.delete"),
                      danger: true,
                      onClick: () => modal.confirm(({ t: liveT }) => ({
                        title: liveT("content.articles.deleteDialog.title"),
                        content: liveT("content.articles.deleteDialog.content"),
                        okText: liveT("content.articles.deleteDialog.confirm"),
                        cancelText: liveT("common.cancel"),
                        okButtonProps: { danger: true },
                        onOk: () => runListAction(async () => { await articles.remove(article.id); await refreshCollections(); await load(); }),
                      })),
                    },
                    ] : []),
                  ]}
                />
              ))}
            </Box>
          )}
        </CatalogSection>
      </div>
      <Drawer
        anchor="right"
        slotProps={{ paper: { sx: { width: `min(100vw, ${tokens.layout.touchTarget * 16}px)` } } }}
        title={editingExisting ? t("content.articles.drawer.editTitle") : activeItem ? t("content.articles.drawer.importTitle") : t("content.articles.drawer.addTitle")}
        open={importOpen || editingExisting}
        destroyOnHidden
        onClose={editingExisting ? closeExistingEdit : closeImportDrawer}
        footer={
          editingExisting ? (
            <ActionToolbar>
              <Button
                variant="contained"
                aria-label={t("content.articles.actions.save")}
                loading={editBusy}
                onClick={() => void saveSingleExisting()}
              >
                {t("content.articles.actions.save")}
              </Button>
            </ActionToolbar>
          ) : (
            <ActionToolbar>
              <Button onClick={addManualDraft} disabled={savingQueue}>{t("content.articles.drawer.manualImport")}</Button>
              {activeItem ? (
                <>
                  {readyItems.length >= 2 && (
                    <Button disabled={savingQueue} onClick={() => void saveAllReady()}>
                      {t("content.articles.drawer.saveAll", { count: readyItems.length })}
                    </Button>
                  )}
                  <Button disabled={savingQueue} onClick={() => void saveQueueItem(activeItem.id, true)}>
                    {t("content.articles.drawer.saveAndContinue")}
                  </Button>
                  <Button
                    variant="contained"
                    aria-label={t("content.articles.actions.save")}
                    loading={savingQueue}
                    onClick={() => void saveQueueItem(activeItem.id, false)}
                  >
                    {t("content.articles.actions.save")}
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={closeImportDrawer} disabled={savingQueue || hasFetching}>
                    {savedCount > 0 ? t("content.articles.actions.done") : t("common.cancel")}
                  </Button>
                  <Button
                    type="submit"
                    form="article-capture-form"
                    variant="contained"
                    loading={hasFetching && importQueue.length === 1}
                  >
                    {t("content.articles.drawer.fetchAndPreview")}
                  </Button>
                </>
              )}
            </ActionToolbar>
          )
        }
      >
        {editingExisting && editDraft ? (
          <div className="bk-article-editor-form">
            <ArticleDraftFields
              editorKey={editId!}
              draft={editDraft}
              markdown={editMarkdown}
              error={editErrorMessage}
              busy={editBusy}
              onDraftChange={setEditDraft}
              onMarkdownChange={(value) => {
                setEditMarkdown(value);
                setEditBodyDirty(true);
              }}
              onImportCover={async (file) => {
                setEditBusy(true);
                setEditError(null);
                try {
                  const image = await readArticleImage(file, locale);
                  setEditDraft(previous => (previous ? { ...previous, coverUrl: image.src } : previous));
                } catch (e) {
                  setEditError(toArticleError(e, "content.articles.errors.actionFailed"));
                } finally {
                  setEditBusy(false);
                }
              }}
              onRemoveCover={() => setEditDraft(previous => (previous ? { ...previous, coverUrl: "" } : previous))}
              onImportBodyImages={async (files) => {
                setEditBusy(true);
                setEditError(null);
                try {
                  return await importImagesForBody(
                    files,
                    editBodyDirty ? articleMarkdownToHtml(editMarkdown, locale) : editDraft.html,
                    editDraft.sourceUrl,
                  );
                } catch (e) {
                  setEditError(toArticleError(e, "content.articles.errors.actionFailed"));
                  return undefined;
                } finally {
                  setEditBusy(false);
                }
              }}
            />
          </div>
        ) : (
          <div className="bk-article-editor-form bk-content-stack">
            <form
              id="article-capture-form"
              className="bk-article-capture-bar"
              onSubmit={(event) => { event.preventDefault(); handleCaptureSubmit(); }}
            >
              {captureErrorMessage && <Alert type="error" title={captureErrorMessage} />}
              <Form.Item
                label={t("content.articles.capture.urlLabel")}
                htmlFor="article-capture-url"
                extra={<p className="bk-article-capture-hint">{t("content.articles.capture.hint")}</p>}
                style={{ marginBottom: 0 }}
              >
                <div className="bk-article-capture-input-row">
                  <Input
                    id="article-capture-url"
                    autoFocus
                    placeholder={t("content.articles.capture.urlPlaceholder")}
                    value={url}
                    onChange={(event) => setUrl(event.target.value)}
                    onPaste={handleCapturePaste}
                  />
                  <Button type="submit">{t("content.articles.capture.submitButton")}</Button>
                </div>
              </Form.Item>
            </form>

            {importQueue.length > 0 && (
              <section className="bk-import-queue-section" aria-label={t("content.articles.capture.queueAriaLabel")}>
                <div className="bk-import-queue-head">
                  <h3 className="bk-import-queue-title">{t("content.articles.capture.queueTitle", { count: importQueue.length })}</h3>
                  <span className="bk-import-queue-summary">
                    {t("content.articles.capture.queueSummary", {
                      ready: readyItems.length,
                      fetching: fetchingCount,
                      saved: savedCount,
                    })}
                  </span>
                </div>
                <ul className="bk-import-queue" aria-label={t("content.articles.capture.queueListAriaLabel")}>
                  {importQueue.map((item, index) => {
                    const isActive = activeItem?.id === item.id;
                    const displayTitle = item.draft?.title.trim() || item.progress?.title?.trim() || item.url || t("content.articles.drawer.untitled");
                    return (
                      <li
                        key={item.id}
                        className="bk-import-queue-item"
                        data-active={isActive ? "true" : "false"}
                      >
                        <div className="bk-import-queue-item-head">
                          {item.status === "READY" ? (
                            <button
                              type="button"
                              className="bk-import-queue-select"
                              aria-pressed={isActive}
                              onClick={() => setActiveItemId(item.id)}
                            >
                              <span className="bk-article-batch-item-title">
                                #{index + 1} {displayTitle}
                              </span>
                              {item.url && <span className="bk-article-batch-item-meta">{item.url}</span>}
                            </button>
                          ) : (
                            <div className="bk-import-queue-static">
                              <span className="bk-article-batch-item-title">
                                #{index + 1} {displayTitle}
                              </span>
                              {item.url && item.url !== displayTitle && (
                                <span className="bk-article-batch-item-meta">{item.url}</span>
                              )}
                            </div>
                          )}
                          <div className="bk-import-queue-actions">
                            {item.status === "QUEUED" && <Tag>{t("content.articles.capture.statusQueued")}</Tag>}
                            {item.status === "FETCHING" && (
                              <Tag color="processing">
                                {t("content.articles.capture.statusFetching", {
                                  percent: Math.max(0, Math.min(100, Math.round(item.progress?.percent ?? 0))),
                                })}
                              </Tag>
                            )}
                            {item.status === "READY" && (
                              <Tag color={isActive ? "blue" : "default"}>
                                {isActive ? t("content.articles.capture.statusActive") : t("content.articles.capture.statusReady")}
                              </Tag>
                            )}
                            {item.status === "SAVING" && <Tag color="processing">{t("content.articles.capture.statusSaving")}</Tag>}
                            {item.status === "SAVED" && <Tag color="success">{t("content.articles.capture.statusSaved")}</Tag>}
                            {item.status === "ERROR" && <Tag color="error">{t("content.articles.capture.statusError")}</Tag>}
                            {item.status === "ERROR" && (
                              <Button size="small" onClick={() => retryQueueItem(item.id)}>
                                {t("common.retry")}
                              </Button>
                            )}
                            {item.status !== "FETCHING" && item.status !== "SAVING" && (
                              <Button size="small" onClick={() => removeQueueItem(item.id)}>
                                {t("content.articles.capture.removeItem")}
                              </Button>
                            )}
                          </div>
                        </div>
                        {item.status === "FETCHING" && item.progress && (
                          <div className="bk-article-capture-progress" role="status" aria-label={t("content.articles.capture.progressAriaLabel")}>
                            <div className="bk-article-capture-progress-head">
                              <span>
                                {(item.progress.itemTotal ?? 1) > 1
                                  ? t("content.articles.capture.batchItemProgress", {
                                      index: item.progress.itemIndex ?? index + 1,
                                      total: item.progress.itemTotal ?? 1,
                                    })
                                  : t("content.articles.capture.singleItemProgress")}
                              </span>
                              <span>{Math.max(0, Math.min(100, Math.round(item.progress.percent)))}%</span>
                            </div>
                            <Progress
                              percent={Math.max(0, Math.min(100, Math.round(item.progress.percent)))}
                              size="small"
                              status="active"
                              showInfo={false}
                            />
                            <p className="bk-article-capture-progress-message">{item.progress.message}</p>
                            <ul className="bk-article-capture-details">
                              {item.progress.url && <li>{t("content.articles.capture.currentUrl", { url: item.progress.url })}</li>}
                              {item.progress.title && (
                                <li>
                                  {t("content.articles.capture.capturedTitle", {
                                    title: item.progress.title,
                                    byline: item.progress.author
                                      ? t("content.articles.capture.authorByline", { author: item.progress.author })
                                      : "",
                                  })}
                                </li>
                              )}
                              {Boolean(item.progress.imageTotal && item.progress.imageTotal > 0) && (
                                <li>
                                  {t("content.articles.capture.capturedImages", {
                                    current: item.progress.imageIndex ?? 0,
                                    total: item.progress.imageTotal ?? 0,
                                  })}
                                </li>
                              )}
                            </ul>
                          </div>
                        )}
                        {item.status === "ERROR" && item.error && (
                          <Alert type="error" title={resolveArticleError(item.error, t)} />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

            {activeItem && activeItem.draft && (
              <section className="bk-import-editor-section bk-content-stack" aria-label={t("content.articles.drawer.editingSectionAriaLabel")}>
                {importQueue.length > 1 && (
                  <h3 className="bk-import-editor-heading">
                    {t("content.articles.drawer.editingItemHeading", {
                      index: activeIndex + 1,
                      title: activeItem.draft.title.trim() || t("content.articles.drawer.untitled"),
                    })}
                  </h3>
                )}
                <ArticleDraftFields
                  editorKey={activeItem.id}
                  draft={activeItem.draft}
                  markdown={activeItem.markdown}
                  error={resolveArticleError(activeItem.error, t)}
                  busy={drawerBusy}
                  onDraftChange={(nextDraft) =>
                    setImportQueue(previous =>
                      previous.map(item => (item.id === activeItem.id ? { ...item, draft: nextDraft } : item)),
                    )
                  }
                  onMarkdownChange={(value) =>
                    setImportQueue(previous =>
                      previous.map(item =>
                        item.id === activeItem.id ? { ...item, markdown: value, bodyDirty: true } : item,
                      ),
                    )
                  }
                  onImportCover={async (file) => {
                    const targetId = activeItem.id;
                    setSavingQueue(true);
                    setImportQueue(previous =>
                      previous.map(item => (item.id === targetId ? { ...item, error: null } : item)),
                    );
                    try {
                      const image = await readArticleImage(file, locale);
                      setImportQueue(previous =>
                        previous.map(item =>
                          item.id === targetId && item.draft
                            ? { ...item, draft: { ...item.draft, coverUrl: image.src } }
                            : item,
                        ),
                      );
                    } catch (e) {
                      const itemError = toArticleError(e, "content.articles.errors.actionFailed");
                      setImportQueue(previous =>
                        previous.map(item => (item.id === targetId ? { ...item, error: itemError } : item)),
                      );
                    } finally {
                      setSavingQueue(false);
                    }
                  }}
                  onRemoveCover={() =>
                    setImportQueue(previous =>
                      previous.map(item =>
                        item.id === activeItem.id && item.draft
                          ? { ...item, draft: { ...item.draft, coverUrl: "" } }
                          : item,
                      ),
                    )
                  }
                  onImportBodyImages={async (files) => {
                    const targetId = activeItem.id;
                    const currentHtml = activeItem.bodyDirty
                      ? articleMarkdownToHtml(activeItem.markdown, locale)
                      : activeItem.draft!.html;
                    const sourceUrl = activeItem.draft!.sourceUrl;
                    setSavingQueue(true);
                    setImportQueue(previous =>
                      previous.map(item => (item.id === targetId ? { ...item, error: null } : item)),
                    );
                    try {
                      return await importImagesForBody(files, currentHtml, sourceUrl);
                    } catch (e) {
                      const itemError = toArticleError(e, "content.articles.errors.actionFailed");
                      setImportQueue(previous =>
                        previous.map(item => (item.id === targetId ? { ...item, error: itemError } : item)),
                      );
                      return undefined;
                    } finally {
                      setSavingQueue(false);
                    }
                  }}
                />
              </section>
            )}
          </div>
        )}
      </Drawer>
      {collectionArticle && <Suspense fallback={null}><AddToArticleCollectionDialog open articleId={collectionArticle.id} articleTitle={collectionArticle.title} articleVisibility={collectionArticle.visibility} onClose={() => setCollectionArticle(null)} /></Suspense>}
    </PageContainer>
  );
}
