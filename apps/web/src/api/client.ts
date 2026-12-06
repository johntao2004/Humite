import { getActiveLocale } from "../i18n/active-locale";
import { compareLocaleText, toLocaleLower } from "../i18n/format";
import { normalizeAppLocale } from "../i18n/locale-resolution";
import { translate } from "../i18n/messages";
import { DEFAULT_LOCALE } from "../i18n/types";
import { matchesThema } from "../domain/thema-filter";
import { pendingPosition, persistPosition, replayPositions, trackSessionSave } from "../auth/session-save";
import { randomId } from "../utils/random-id";
import { uploadBinary } from "./binary-upload";
import { getDemoBooks, getDemoRecycleBin, getDemoUsers } from "../data/demo";
import {
  DEFAULT_SITE_SETTINGS,
  DEMO_AI_MODELS,
  getDefaultSiteSettings,
  getDemoLibraryRoots,
  localizeDemoAiSettings,
  localizeDemoBook,
  localizeDemoBooklist,
  localizeDemoCategory,
  localizeDemoMetadataProviders,
  localizeDemoRecycleEntry,
  localizeDemoUser,
  markDemoBookEdited,
  markDemoBookRenamed,
  markDemoBooklistEdited,
  markDemoCategoryEdited,
  type DemoBooklist,
  type DemoCategory,
} from "./demo-localization";
import {
  demoCheckSystemUpdates,
  demoDismissSystemUpdate,
  demoGetCurrentSystemUpgrade,
  demoGetSystemUpdateStatus,
  demoTriggerSystemUpgrade,
  demoUpdateSystemUpdateSettings,
} from "./demo-system-updates";
import type {
  AppLocale,
  Book,
  BookIdentifier,
  BookKnowledge,
  BookKnowledgeDraft,
  BookStatus,
  BookStatusInput,
  MetadataTerm,
  MetadataTermInput,
  MetadataTermKind,
  BooklistDetail,
  BooklistKind,
  BooklistList,
  BooklistVisibility,
  BookPage,
  BrowseBook,
  BrowseBookPage,
  CategoryDetail,
  CategoryList,
  ChangePasswordInput,
  DisplayBook,
  DisplayBookPage,
  BookMetadata,
  PublicBookMetadata,
  BookMetadataDraft,
  BookUpload,
  CurrentUpgradeJobResponse,
  AiProviderInfo,
  AiProviderModelsResult,
  AiServiceAvailability,
  AiSettings,
  AiSettingsInput,
  MetadataProviderSettings,
  MetadataProviderSettingsInput,
  FileOperation,
  FileConflict,
  FileTaskHistoryPage,
  FileOperationPreview,
  FileOperationType,
  LibraryRoot,
  LoginResult,
  LoginTwoFactorConfirmResponse,
  LoginTwoFactorPolicy,
  ContentStorageArea,
  ManagedUser,
  Annotation,
  AnnotationBookPage,
  ReadingPosition,
  ReadingOverview,
  ReaderFont,
  RecoveryOptions,
  WeeklyReadingStats,
  RecycleBinEntry,
  SessionUser,
  SiteSettings,
  SystemUpdateSettingsInput,
  SystemUpdateStatusView,
  TwoFactorEnrollment,
  TwoFactorRecoveryResetInput,
  UpgradeJobView,
  UserRole,
} from "../domain/types";
import { isTwoFactorLoginChallenge } from "../domain/types";
import { PRESET_READER_FONTS } from "../components/readers/reader-fonts";

export type { SiteSettings } from "../domain/types";
export { DEFAULT_SITE_SETTINGS } from "./demo-localization";
export { resetDemoSystemUpdateState, setDemoSystemUpdateState } from "./demo-system-updates";

const demoMode = import.meta.env.VITE_DEMO_MODE === "true";

const pause = (duration = 180) => (
  import.meta.env.MODE === "test"
    ? Promise.resolve()
    : new Promise((resolve) => window.setTimeout(resolve, duration))
);

import { createApiRequestError, ApiRequestError } from "./errors";
export { ApiRequestError } from "./errors";

const AUTH_TIMEOUT_MS = 15_000;
const connectionError = () => translate(getActiveLocale(), "errors.connectionError");
async function responseError(response: Response): Promise<ApiRequestError> {
  const payload = await response.json().catch(() => ({}));
  return createApiRequestError(response.status, payload, {
    requestId: response.headers.get("X-Request-ID"),
    locale: getActiveLocale(),
  });
}

let csrfToken: string | undefined;

function readCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const prefix = `${name}=`;
  const value = document.cookie.split("; ").find((entry) => entry.startsWith(prefix))?.slice(prefix.length);
  return value ? decodeURIComponent(value) : undefined;
}

async function ensureCsrfToken(signal?: AbortSignal): Promise<string> {
  if (csrfToken) return csrfToken;
  const response = await fetch("/api/v1/auth/csrf", {
    credentials: "include",
    signal,
    headers: { "X-Humite-Locale": getActiveLocale() },
  });
  if (!response.ok) throw await responseError(response);
  const body = await response.json() as { token: string };
  csrfToken = readCookie("XSRF-TOKEN") ?? body.token;
  return csrfToken;
}

// 功能接口失败不能证明会话过期；缺失路由或上游错误处理也可能意外返回 401。
// A failed feature endpoint is not proof that the session itself expired.
// Missing routes and upstream error handlers can also return an unexpected 401.
let sessionExpiryCheck: Promise<boolean> | undefined;
// 功能接口 401 需由会话接口再次确认；共享进行中的检查避免并发探测。
// A feature-endpoint 401 requires session-endpoint confirmation; share the in-flight probe across callers.
function confirmSessionExpired(): Promise<boolean> {
  if (!sessionExpiryCheck) {
    sessionExpiryCheck = fetch("/api/v1/auth/session", {
      credentials: "include",
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
      headers: { "X-Humite-Locale": getActiveLocale() },
    }).then(response => response.status === 401).catch(() => false)
      .finally(() => { sessionExpiryCheck = undefined; });
  }
  return sessionExpiryCheck;
}

// 统一传输层处理 Cookie、CSRF、超时与错误；下方还包含独立的演示数据分支。
// The shared transport handles cookies, CSRF, timeouts and errors; separate demo-data branches also live below.
async function sendApiRequest(path: string, init: RequestInit = {}, options: { timeoutMs?: number } = {}): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  const needsCsrf = !["GET", "HEAD", "OPTIONS"].includes(method);
  const timeoutMs = options.timeoutMs ?? (path.startsWith("/mail/") || path.startsWith("/auth/recovery") ? 30000 : path.startsWith("/auth/") ? AUTH_TIMEOUT_MS : undefined);
  const timeoutSignal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
  const signal = init.signal && timeoutSignal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : init.signal ?? timeoutSignal;
  let requestCsrfToken: string | undefined;
  const send = (token?: string) => fetch(`/api/v1${path}`, {
    credentials: "include",
    ...init,
    signal,
    headers: {
      "X-Humite-Locale": getActiveLocale(),
      ...(!(init.body instanceof Blob) && !(init.body instanceof ArrayBuffer) ? { "Content-Type": "application/json" } : {}),
      ...(token ? { "X-XSRF-TOKEN": token } : {}),
      ...init.headers,
    },
  });
  try {
    requestCsrfToken = needsCsrf ? await ensureCsrfToken(signal) : undefined;
    let response = await send(requestCsrfToken);
    // 写请求 403 仅刷新 CSRF 后重试一次；业务幂等性仍需由对应接口保证。
    // A mutating 403 refreshes CSRF and retries once; each endpoint still owns its business idempotency.
    if (response.status === 403 && needsCsrf) {
      csrfToken = undefined;
      requestCsrfToken = await ensureCsrfToken(signal);
      response = await send(requestCsrfToken);
    }
    if (!response.ok) {
      const skipSessionExpiryProbe =
        path === "/auth/login" ||
        path === "/auth/session" ||
        path.startsWith("/auth/login/two-factor/") ||
        path.startsWith("/auth/recovery/two-factor/");
      if (response.status === 401 && !skipSessionExpiryProbe && await confirmSessionExpired()) {
        window.dispatchEvent(new Event("humite:session-expired"));
      }
      throw await responseError(response);
    }
    return response;
  } catch (reason) {
    if (timeoutSignal?.aborted && !init.signal?.aborted) {
      const locale = getActiveLocale();
      throw new Error(path.startsWith("/auth/") || path.startsWith("/mail/")
        ? translate(locale, "errors.authTimeout")
        : translate(locale, "errors.requestTimeout"), { cause: reason });
    }
    if (reason instanceof TypeError) throw new Error(connectionError(), { cause: reason });
    throw reason;
  }
}

export async function request<T>(path: string, init: RequestInit = {}, options: { timeoutMs?: number } = {}): Promise<T> {
  if (demoMode && (path === "/reading-posts" || path.startsWith("/reading-posts?") || path.startsWith("/reading-posts/"))) {
    return handleDemoReadingPostRequest(path, init) as Promise<T>;
  }
  const response = await sendApiRequest(path, init, options);
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export async function streamNdjson<T>(
  path: string,
  init: RequestInit,
  onEvent: (event: T) => void,
  options: { timeoutMs?: number } = {},
): Promise<void> {
  const response = await sendApiRequest(path, init, options);
  if (!response.body) {
    const text = await response.text();
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) onEvent(JSON.parse(trimmed) as T);
    }
    return;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        let newlineIndex = buffer.indexOf("\n");
        while (newlineIndex >= 0) {
          const line = buffer.slice(0, newlineIndex).trim();
          buffer = buffer.slice(newlineIndex + 1);
          if (line) onEvent(JSON.parse(line) as T);
          newlineIndex = buffer.indexOf("\n");
        }
      }
      if (done) break;
    }
    buffer += decoder.decode();
    const tail = buffer.trim();
    if (tail) onEvent(JSON.parse(tail) as T);
  } catch (reason) {
    if (reason instanceof TypeError) throw new Error(connectionError(), { cause: reason });
    throw reason;
  } finally {
    reader.releaseLock();
  }
}

let users = getDemoUsers("zh-CN");
let books = getDemoBooks("zh-CN");
let displayBookIds = books.filter((book) => book.status === "AVAILABLE").map((book) => book.id);
let displayRevision = 0;
let demoAiSettings: AiSettings = {
  enabled: false,
  autoMatch: true,
  maxCandidates: 4,
  timeoutSeconds: 20,
  providers: [
    { id: "openai", label: "OpenAI", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "https://api.openai.com/v1", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "deepseek", label: "DeepSeek", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "https://api.deepseek.com", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "zhipu", label: "智谱", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "https://open.bigmodel.cn/api/paas/v4/", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "qwen", label: "通义千问", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "siliconflow", label: "SiliconFlow", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "https://api.siliconflow.cn/v1", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "anthropic", label: "Anthropic", type: "ANTHROPIC", enabled: false, baseUrl: "https://api.anthropic.com", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "gemini", label: "Google Gemini", type: "GEMINI", enabled: false, baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "", configured: false, available: false, apiKeyConfigured: false },
    { id: "ollama", label: "Ollama（本地）", type: "OPENAI_COMPATIBLE", enabled: false, baseUrl: "http://127.0.0.1:11434/v1", model: "", configured: false, available: false, apiKeyConfigured: false },
  ],
};

let categories: DemoCategory[] = [
  { id: "category-literature", name: "文学与叙事", description: "小说、散文与那些需要慢慢进入的故事。", bookIds: ["book-1", "book-4", "book-5", "book-7", "book-11"] },
  { id: "category-nature", name: "自然观察", description: "从一片叶到一条海岸线，记录世界细微的变化。", bookIds: ["book-3", "book-6", "book-8", "book-12"] },
  { id: "category-journey", name: "旅行与地方", description: "灯塔、城市、山脉和远方的路径。", bookIds: ["book-2", "book-4", "book-7", "book-9", "book-12"] },
  { id: "category-reading", name: "阅读生活", description: "关于书、时间和阅读方法的私人练习。", bookIds: ["book-8", "book-10", "book-11"] },
];

let booklists: DemoBooklist[] = [
  { id: "booklist-autumn", ownerId: "user-owner", ownerDisplayName: "林", kind: "OFFICIAL", visibility: "PUBLIC", title: "秋日慢读", description: "适合在天色变早的傍晚，慢慢翻开的四本书。", bookIds: ["book-1", "book-3", "book-9", "book-11"], revision: 0, updatedAt: "2026-08-26T09:00:00Z" },
  { id: "booklist-weekend", ownerId: "user-admin", ownerDisplayName: "书库管理员", kind: "OFFICIAL", visibility: "MEMBERS", title: "周末共读", description: "这个周末，从灯塔出发，再回到海岸线。", bookIds: ["book-2", "book-7", "book-12"], revision: 0, updatedAt: "2026-08-25T10:00:00Z" },
  { id: "booklist-private", ownerId: "user-owner", ownerDisplayName: "林", kind: "PERSONAL", visibility: "PRIVATE", title: "想读的自然笔记", description: "先收好，等下一个安静的下午。", bookIds: ["book-3", "book-6", "book-8"], revision: 0, updatedAt: "2026-08-24T08:00:00Z" },
  { id: "booklist-public", ownerId: "user-member", ownerDisplayName: "家庭成员", kind: "PERSONAL", visibility: "PUBLIC", title: "灯塔与远方", description: "几本关于出发、等待与归来的书。", bookIds: ["book-2", "book-7", "book-9"], revision: 0, updatedAt: "2026-08-23T07:00:00Z" },
];
interface DemoReadingPost {
  id: string;
  kind: "BOOK" | "ARTICLE";
  sourceId: string;
  sourceTitle: string;
  userId: string;
  authorName: string;
  title: string;
  markdown: string | null;
  excerpt: string;
  visibility: "PRIVATE" | "LIBRARY";
  revision: number;
  createdAt: string;
  updatedAt: string;
}

let recycleBin = getDemoRecycleBin("zh-CN");
let operations: FileOperation[] = [];
let annotations: Annotation[] = [];
let demoReadingPosts: DemoReadingPost[] = [];
const readingPositions = new Map<string, ReadingPosition>();
const readingTimeDaily = new Map<string, number>();
let readerFonts: ReaderFont[] = [...PRESET_READER_FONTS];

function displayBook(book: Book, sortOrder: number): DisplayBook {
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    description: book.description,
    format: book.format,
    coverUrl: book.coverUrl,
    available: book.status === "AVAILABLE",
    sortOrder,
  };
}

function normalizeSessionUser(session: SessionUser): SessionUser {
  return session.preferredLanguage === undefined
    ? session
    : { ...session, preferredLanguage: normalizeAppLocale(session.preferredLanguage) };
}

function demoSessionUser(): SessionUser | null {
  try {
    const value = sessionStorage.getItem("humite-demo-session");
    if (!value) return null;
    return normalizeSessionUser(JSON.parse(value) as SessionUser);
  } catch {
    return null;
  }
}

async function handleDemoReadingPostRequest(path: string, init: RequestInit): Promise<unknown> {
  await pause(40);
  const locale = getActiveLocale();
  const user = demoSessionUser();
  if (!user) throw new ApiRequestError(translate(locale, "errors.demoAuthRequired"), 403, "AUTH_REQUIRED");
  const method = (init.method ?? "GET").toUpperCase();
  const url = new URL(path, "http://demo.local");
  const resolveSourceTitle = (kind: "BOOK" | "ARTICLE", sourceId: string, fallback = translate(locale, "errors.demoReadingPostBookFallback")) => {
    if (kind !== "BOOK") return fallback;
    const rawBook = books.find((book) => book.id === sourceId);
    return rawBook ? localizeDemoBook(rawBook, locale).title : fallback;
  };

  if (url.pathname === "/reading-posts" && method === "GET") {
    const kind = url.searchParams.get("kind") ?? "ALL";
    const sourceId = url.searchParams.get("sourceId");
    if (sourceId) {
      if (kind !== "BOOK") throw new ApiRequestError(translate(locale, "errors.demoReadingPostFilterUnsupported"), 400, "UNSUPPORTED_POST_FILTER");
      const items = demoReadingPosts
        .filter((post) => post.kind === "BOOK" && post.sourceId === sourceId && (post.userId === user.id || post.visibility === "LIBRARY"))
        .map((post) => ({ ...post, sourceTitle: resolveSourceTitle("BOOK", post.sourceId, post.sourceTitle) }));
      return { items, nextCursor: null };
    }
    const items = demoReadingPosts
      .filter((post) => post.userId === user.id && (kind === "ALL" || post.kind === kind))
      .map((post) => ({ ...post, markdown: null, sourceTitle: resolveSourceTitle(post.kind, post.sourceId, post.sourceTitle) }));
    return { items, nextCursor: null };
  }

  if (url.pathname === "/reading-posts" && method === "POST") {
    const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as {
      kind?: "BOOK" | "ARTICLE";
      sourceId?: string;
      title?: string;
      markdown?: string;
      visibility?: "PRIVATE" | "LIBRARY";
    };
    const kind = body.kind === "ARTICLE" ? "ARTICLE" : "BOOK";
    const sourceId = body.sourceId ?? "";
    const title = body.title?.trim() ?? "";
    const markdown = body.markdown ?? "";
    if (!sourceId || !title || title.length > 200 || !markdown.trim() || markdown.length > 500_000) {
      throw new ApiRequestError(translate(locale, "errors.demoReadingPostInvalid"), 400, "POST_INVALID");
    }
    const now = new Date().toISOString();
    const created: DemoReadingPost = {
      id: randomId(),
      kind,
      sourceId,
      sourceTitle: resolveSourceTitle(
        kind,
        sourceId,
        translate(locale, kind === "BOOK" ? "errors.demoReadingPostBookFallback" : "errors.demoReadingPostArticleFallback"),
      ),
      userId: user.id,
      authorName: user.displayName,
      title,
      markdown,
      excerpt: markdown.slice(0, 240),
      visibility: body.visibility === "LIBRARY" ? "LIBRARY" : "PRIVATE",
      revision: 1,
      createdAt: now,
      updatedAt: now,
    };
    demoReadingPosts = [created, ...demoReadingPosts];
    return { ...created };
  }

  const itemMatch = /^\/reading-posts\/(BOOK|ARTICLE)\/([^/]+)$/.exec(url.pathname);
  if (itemMatch) {
    const kind = itemMatch[1] as "BOOK" | "ARTICLE";
    const id = decodeURIComponent(itemMatch[2]);
    if (method === "GET") {
      const found = demoReadingPosts.find((post) => post.kind === kind && post.id === id && (post.userId === user.id || post.visibility === "LIBRARY"));
      if (!found) throw new ApiRequestError(translate(locale, "errors.demoReadingPostNotFound"), 404, "POST_NOT_FOUND");
      return { ...found, sourceTitle: resolveSourceTitle(found.kind, found.sourceId, found.sourceTitle) };
    }
    if (method === "PUT") {
      const body = JSON.parse(typeof init.body === "string" ? init.body : "{}") as {
        title?: string;
        markdown?: string;
        visibility?: "PRIVATE" | "LIBRARY";
        revision?: number;
      };
      const existing = demoReadingPosts.find((post) => post.kind === kind && post.id === id && post.userId === user.id);
      if (!existing) throw new ApiRequestError(translate(locale, "errors.demoReadingPostNotFound"), 404, "POST_NOT_FOUND");
      const title = body.title?.trim() ?? "";
      const markdown = body.markdown ?? "";
      if (!title || title.length > 200 || !markdown.trim() || markdown.length > 500_000) {
        throw new ApiRequestError(translate(locale, "errors.demoReadingPostInvalid"), 400, "POST_INVALID");
      }
      if (body.revision !== existing.revision) {
        throw new ApiRequestError(translate(locale, "errors.demoReadingPostConflict"), 409, "REVISION_CONFLICT");
      }
      const updated: DemoReadingPost = {
        ...existing,
        sourceTitle: resolveSourceTitle(existing.kind, existing.sourceId, existing.sourceTitle),
        title,
        markdown,
        excerpt: markdown.slice(0, 240),
        visibility: body.visibility === "LIBRARY" || body.visibility === "PRIVATE" ? body.visibility : existing.visibility,
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      demoReadingPosts = demoReadingPosts.map((post) => (post.kind === kind && post.id === id ? updated : post));
      return { ...updated };
    }
  }

  throw new ApiRequestError(translate(locale, "errors.demoReadingPostInvalidPath"), 404, "POST_NOT_FOUND");
}

function browseBook(book: Book): BrowseBook {
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    description: book.description,
    format: book.format,
    coverUrl: book.coverUrl,
    available: book.status === "AVAILABLE",
    addedAt: book.addedAt,
  };
}

function canManageDemo(user: SessionUser | null): boolean {
  return user?.role === "OWNER" || user?.role === "ADMIN";
}

function visibleDemoBookIds(user: SessionUser | null): Set<string> {
  return user ? new Set(books.map((book) => book.id)) : new Set(displayBookIds);
}

function demoCategory(category: DemoCategory, user: SessionUser | null): CategoryDetail {
  const locale = getActiveLocale();
  const localizedCategory = localizeDemoCategory(category, locale);
  const visibleIds = visibleDemoBookIds(user);
  const visibleBooks = localizedCategory.bookIds
    .filter((id) => visibleIds.has(id))
    .map((id) => books.find((book) => book.id === id))
    .filter((book): book is Book => Boolean(book))
    .map((book) => localizeDemoBook(book, locale))
    .sort((left, right) => right.addedAt.localeCompare(left.addedAt));
  return {
    id: localizedCategory.id,
    name: localizedCategory.name,
    description: localizedCategory.description,
    bookCount: visibleBooks.length,
    previewBooks: visibleBooks.slice(0, 3).map(browseBook),
    editable: canManageDemo(user),
  };
}

function canViewDemoBooklist(booklist: DemoBooklist, user: SessionUser | null): boolean {
  if (!user) return booklist.visibility === "PUBLIC";
  return booklist.ownerId === user.id || booklist.visibility !== "PRIVATE";
}

function canEditDemoBooklist(booklist: DemoBooklist, user: SessionUser | null): boolean {
  if (!user) return false;
  if (booklist.visibility === "PRIVATE" && booklist.ownerId !== user.id) return false;
  return booklist.kind === "OFFICIAL" ? canManageDemo(user) : booklist.ownerId === user.id;
}

function ensureDemoBooklistTitleAvailable(ownerId: string, title: string, current?: DemoBooklist) {
  const locale = getActiveLocale();
  const titleKey = toLocaleLower(title.trim(), locale);
  if (
    current
    && (
      titleKey === toLocaleLower(current.title.trim(), locale)
      || titleKey === toLocaleLower(localizeDemoBooklist(current, locale).title.trim(), locale)
    )
  ) {
    return;
  }
  if (
    booklists.some((booklist) => {
      if (booklist.ownerId !== ownerId) return false;
      const localizedTitle = localizeDemoBooklist(booklist, locale).title.trim();
      return toLocaleLower(booklist.title.trim(), locale) === titleKey || toLocaleLower(localizedTitle, locale) === titleKey;
    })
  ) {
    throw new ApiRequestError(translate(locale, "errors.demoBooklistTitleExists"), 409, "LIST_TITLE_EXISTS");
  }
}

function demoBooklist(booklist: DemoBooklist, user: SessionUser | null): BooklistDetail {
  const locale = getActiveLocale();
  const localizedBooklist = localizeDemoBooklist(booklist, locale);
  const visibleIds = visibleDemoBookIds(user);
  const visibleBooks = localizedBooklist.bookIds
    .filter((id) => visibleIds.has(id))
    .map((id) => books.find((book) => book.id === id))
    .filter((book): book is Book => Boolean(book))
    .map((book) => localizeDemoBook(book, locale));
  const editable = canEditDemoBooklist(localizedBooklist, user);
  return {
    id: localizedBooklist.id,
    title: localizedBooklist.title,
    description: localizedBooklist.description,
    kind: localizedBooklist.kind,
    visibility: localizedBooklist.visibility,
    ownerDisplayName: localizedBooklist.ownerDisplayName,
    bookCount: visibleBooks.length,
    previewBooks: visibleBooks.slice(0, 4).map(browseBook),
    ownedByViewer: user?.id === localizedBooklist.ownerId,
    editable,
    revision: localizedBooklist.revision,
    hiddenPublicBookCount: editable && localizedBooklist.visibility === "PUBLIC"
      ? localizedBooklist.bookIds.filter((id) => !displayBookIds.includes(id)).length
      : 0,
    updatedAt: localizedBooklist.updatedAt,
  };
}

function demoRenameTarget(book: Book, requestedName: string): string {
  const extension = `.${book.format.toLowerCase()}`;
  const trimmedName = requestedName.trim();
  const name = trimmedName.toLowerCase().endsWith(extension)
    ? trimmedName.slice(0, -extension.length)
    : trimmedName;
  const segments = book.relativePath.split("/");
  segments[segments.length - 1] = `${name}${extension}`;
  return `${book.libraryRoot}/${segments.join("/")}`;
}

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function demoWeeklyReadingStats(): WeeklyReadingStats {
  const today = new Date();
  const weekStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const day = weekStart.getDay() || 7;
  weekStart.setDate(weekStart.getDate() - day + 1);
  const previousWeekStart = new Date(weekStart);
  previousWeekStart.setDate(previousWeekStart.getDate() - 7);
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setDate(date.getDate() + index);
    const dateKey = localDateKey(date);
    return { date: dateKey, seconds: readingTimeDaily.get(dateKey) ?? 0 };
  });
  const previousWeekSeconds = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(previousWeekStart);
    date.setDate(date.getDate() + index);
    return readingTimeDaily.get(localDateKey(date)) ?? 0;
  }).reduce((total, seconds) => total + seconds, 0);
  return {
    weekStart: days[0].date,
    weekEnd: days[6].date,
    totalSeconds: days.reduce((total, item) => total + item.seconds, 0),
    previousWeekSeconds,
    days,
  };
}
let demoSiteSettingsOverride: SiteSettings | null = null;

export interface PasswordPolicy { minLength: number; requireUppercase: boolean; requireLowercase: boolean; requireDigit: boolean; requireSpecial: boolean; }
let demoPasswordPolicy: PasswordPolicy = {minLength:8, requireUppercase:false, requireLowercase:false, requireDigit:false, requireSpecial:false};
let demoLoginTwoFactorPolicy: LoginTwoFactorPolicy = { enabled: false, configured: true, revision: 0 };
export interface MailSettings {
  enabled: boolean; host: string; port: number; security: string; username: string;
  password: string; sender: string; publicUrl: string; passwordConfigured: boolean;
}

let demoMetadataProviders: MetadataProviderSettings = { providers: [
  { id: "OPEN_LIBRARY", label: "Open Library", enabled: true, available: true, description: "按 ISBN、书名与作者查询作品及各版本资料。", homepage: "https://openlibrary.org/developers/api" },
  { id: "WIKIDATA", label: "Wikidata", enabled: false, available: true, description: "查询开放书目、版本与出版信息。", homepage: "https://www.wikidata.org/wiki/Wikidata:Data_access" },
] };

const demoMetadataTerms: MetadataTerm[] = [];
type DemoBookMetadataOverride = Omit<BookMetadata, "id" | "coverCacheKey" | "coverUrl" | "publiclyVisible" | "isRead" | "archived">;
const demoBookMetadataOverrides = new Map<string, DemoBookMetadataOverride>();
const demoUserBookStates = new Map<string, { isRead: boolean; archived: boolean }>();

function demoBookStateKey(bookId: string): string {
  return `${demoSessionUser()?.id ?? "anonymous"}:${bookId}`;
}

function getDemoBookState(bookId: string): { isRead: boolean; archived: boolean } {
  return demoUserBookStates.get(demoBookStateKey(bookId)) ?? { isRead: false, archived: false };
}

function withDemoBookState(book: Book): Book {
  const state = getDemoBookState(book.id);
  return {
    ...book,
    isRead: state.isRead,
    archived: state.archived,
  };
}

const MAX_IDENTIFIERS = 30;

function normalizeBookIdentifiers(identifiers?: BookIdentifier[]): BookIdentifier[] {
  if (!identifiers || identifiers.length === 0) return [];
  const normalized: BookIdentifier[] = [];
  const seen = new Set<string>();
  for (const entry of identifiers) {
    const type = entry.type.trim();
    const value = entry.value.trim();
    if (!type && !value) continue;
    if (Boolean(type) !== Boolean(value)) {
      throw new ApiRequestError("书号类型和编号必须同时填写", 400, "INVALID_BOOK_IDENTIFIER");
    }
    const key = `${type}\u0000${value}`;
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push({ type, value });
    }
  }
  return normalized.slice(0, MAX_IDENTIFIERS);
}

function syncIsbnInIdentifiers(current: readonly BookIdentifier[], isbn?: string): BookIdentifier[] {
  const cleanIsbn = isbn?.trim() || undefined;
  const result: BookIdentifier[] = [];
  let replaced = false;
  for (const entry of current) {
    if (entry.type.trim().toUpperCase() === "ISBN") {
      if (!replaced && cleanIsbn) {
        result.push({ type: "ISBN", value: cleanIsbn });
        replaced = true;
      }
    } else {
      result.push(entry);
    }
  }
  if (!replaced && cleanIsbn) {
    result.unshift({ type: "ISBN", value: cleanIsbn });
  }
  return result.slice(0, MAX_IDENTIFIERS);
}

function normalizeBookRating(rating?: number | null): number | undefined {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) return undefined;
  return Math.round(rating);
}

function resolveDemoBookMetadata(bookId: string, locale: AppLocale): BookMetadata {
  const rawBook = books.find((candidate) => candidate.id === bookId);
  if (!rawBook) throw new Error(translate(locale, "errors.demoBookNotFound"));
  const book = localizeDemoBook(rawBook, locale);
  const saved = demoBookMetadataOverrides.get(bookId);
  const state = getDemoBookState(bookId);
  const isbn = saved ? (saved.isbn ?? "") : "";
  const identifiers = saved?.identifiers !== undefined
    ? saved.identifiers
    : isbn.trim()
      ? [{ type: "ISBN", value: isbn.trim() }]
      : [];
  return {
    id: book.id,
    title: saved?.title ?? book.title,
    subtitle: saved?.subtitle,
    authors: saved?.authors ?? [book.author],
    translators: saved?.translators ?? [],
    description: saved ? saved.description : book.description,
    language: saved ? saved.language : (locale === "en" ? "en" : "zh-CN"),
    publisher: saved ? saved.publisher : (locale === "en" ? "Humite Press" : "Humite典藏"),
    publishedDate: saved ? saved.publishedDate : "2026",
    isbn,
    identifiers,
    rating: saved?.rating,
    series: saved ? saved.series : (book.series ?? (locale === "en" ? "Lantern Collection" : "灯火集")),
    seriesIndex: saved?.seriesIndex,
    tags: saved?.tags ?? book.tags,
    subjectCodes: saved?.subjectCodes ?? book.subjectCodes ?? [],
    knowledgeTerms: saved?.knowledgeTerms,
    knowledgeDraft: saved?.knowledgeDraft,
    authorBiography: saved?.authorBiography,
    tableOfContents: saved?.tableOfContents,
    sources: saved?.sources ?? {},
    publiclyVisible: displayBookIds.includes(bookId),
    isRead: state.isRead,
    archived: state.archived,
  };
}

export const api = {
  siteSettings: async (signal?: AbortSignal): Promise<SiteSettings> => {
    const raw = demoMode
      ? (demoSiteSettingsOverride ? { ...demoSiteSettingsOverride } : getDefaultSiteSettings(getActiveLocale()))
      : { ...DEFAULT_SITE_SETTINGS, ...(await request<Partial<SiteSettings>>("/site-settings", { signal })) };
    return {
      ...raw,
      defaultLanguage: normalizeAppLocale(raw.defaultLanguage) ?? DEFAULT_LOCALE,
    };
  },
  async saveSiteSettings(input: SiteSettings): Promise<SiteSettings> {
    const normalized: SiteSettings = {
      ...input,
      defaultLanguage: normalizeAppLocale(input.defaultLanguage) ?? DEFAULT_LOCALE,
    };
    if (demoMode) {
      demoSiteSettingsOverride = { ...normalized };
      return { ...normalized };
    }
    const saved = await request<Partial<SiteSettings>>("/site-settings", {
      method: "PUT",
      body: JSON.stringify(normalized),
    });
    return {
      ...DEFAULT_SITE_SETTINGS,
      ...saved,
      defaultLanguage: normalizeAppLocale(saved.defaultLanguage) ?? normalized.defaultLanguage,
    };
  },
  passwordPolicy: async (): Promise<PasswordPolicy> => demoMode ? {...demoPasswordPolicy} : request("/auth/password-policy"),
  savePasswordPolicy: async (input: PasswordPolicy): Promise<PasswordPolicy> => {
    if (demoMode) {demoPasswordPolicy={...input}; return {...input};}
    return request("/users/password-policy", {method:"PUT", body:JSON.stringify(input)});
  },
  loginTwoFactorPolicy: async (): Promise<LoginTwoFactorPolicy> => {
    if (demoMode) return { ...demoLoginTwoFactorPolicy };
    return request<LoginTwoFactorPolicy>("/users/login-two-factor-policy");
  },
  saveLoginTwoFactorPolicy: async (enabled: boolean, revision?: number): Promise<LoginTwoFactorPolicy> => {
    if (demoMode) {
      if (revision !== undefined && revision !== demoLoginTwoFactorPolicy.revision) {
        throw new ApiRequestError("Conflict", 409, "LOGIN_TWO_FACTOR_POLICY_CONFLICT");
      }
      demoLoginTwoFactorPolicy = {
        ...demoLoginTwoFactorPolicy,
        enabled,
        revision: demoLoginTwoFactorPolicy.revision + 1,
      };
      return { ...demoLoginTwoFactorPolicy };
    }
    return request<LoginTwoFactorPolicy>("/users/login-two-factor-policy", {
      method: "PUT",
      body: JSON.stringify(revision !== undefined ? { enabled, revision } : { enabled }),
    });
  },
  mailSettings: () => request<MailSettings>("/mail/settings"),
  saveMailSettings: (input: MailSettings) => request<MailSettings>("/mail/settings", {method: "PUT", body: JSON.stringify(input)}),
  testMail: (email: string) => request<void>("/mail/test", {method: "POST", body: JSON.stringify({email})}),
  recoveryEmail: () => request<{email: string}>("/auth/recovery-email"),
  bindRecoveryEmail: (email: string, password: string) => request<void>("/auth/recovery-email", {method: "POST", body: JSON.stringify({email, password})}),
  recoveryOptions: async (): Promise<RecoveryOptions> => {
    if (demoMode) return { mailEnabled: true, twoFactorConfigured: true };
    return request<RecoveryOptions>("/auth/recovery/options");
  },
  requestPasswordReset: (email: string) => request<void>("/auth/recovery/request", {method: "POST", body: JSON.stringify({email})}),
  verifyRecoveryEmail: (token: string) => request<void>("/auth/recovery/verify", {method: "POST", body: JSON.stringify({token})}),
  resetPassword: (token: string, password: string) => request<void>("/auth/recovery/reset", {method: "POST", body: JSON.stringify({token, password})}),
  resetPasswordWithTwoFactor: async (input: TwoFactorRecoveryResetInput): Promise<void> => {
    if (demoMode) {
      await pause();
      return;
    }
    return request<void>("/auth/recovery/two-factor/reset", { method: "POST", body: JSON.stringify(input) });
  },
  isDemo: demoMode,

  async sessionStatus(): Promise<{ expiresAt: number; revocationRequested: boolean; serverTime: number }> {
    if (demoMode) return { expiresAt: Date.now()+86400000, revocationRequested:false, serverTime:Date.now() };
    return request("/auth/session-status");
  },
  async activeSessions(): Promise<ActiveSession[]> { if(demoMode) return []; return request("/users/active-sessions"); },
  async sessionPolicy(): Promise<{maxMinutes:number}> { if(demoMode) return {maxMinutes:1440}; return request("/users/session-policy"); },
  async saveSessionPolicy(maxMinutes:number): Promise<{maxMinutes:number}> { return request("/users/session-policy",{method:"PUT",body:JSON.stringify({maxMinutes})}); },
  async replayReadingProgress() { if(!demoMode) await replayPositions(entry=>request(`/books/${entry.bookId}/position`,{method:"PUT",body:JSON.stringify({locator:entry.locator,progress:entry.progress,deviceId:"web"})})); },
  async getSession(): Promise<SessionUser | null> {
    if (demoMode) return null;
    try {
      const session = await request<SessionUser | null>("/auth/session");
      return session ? normalizeSessionUser(session) : null;
    } catch (reason) {
      if (reason instanceof ApiRequestError && reason.status === 401) return null;
      throw reason;
    }
  },

  async getSetupStatus(signal?: AbortSignal): Promise<{ initialized: boolean }> {
    if (demoMode) return { initialized: users.length > 0 };
    return request("/auth/setup-status", { signal }, { timeoutMs: 8_000 });
  },

  async login(username: string, password: string): Promise<LoginResult> {
    if (!demoMode) {
      const result = await request<LoginResult>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
      csrfToken = undefined;
      return isTwoFactorLoginChallenge(result) ? result : normalizeSessionUser(result);
    }
    await pause();
    const user = users.find((candidate) => candidate.username === username && candidate.status === "ACTIVE");
    if (!user || password.length < 4) throw new Error(translate(getActiveLocale(), "errors.demoInvalidCredentials"));
    return {
      ...normalizeSessionUser(localizeDemoUser(user, getActiveLocale())),
      canChangePasswordWithoutCurrent: user.mustChangePassword,
    };
  },

  async verifyLoginTwoFactor(code: string, recovery: boolean): Promise<SessionUser> {
    if (!demoMode) {
      const session = await request<SessionUser>("/auth/login/two-factor/verify", {
        method: "POST",
        body: JSON.stringify({ code, recovery }),
      });
      csrfToken = undefined;
      return normalizeSessionUser(session);
    }
    await pause();
    const fallbackUser = users[0];
    return normalizeSessionUser(localizeDemoUser(fallbackUser, getActiveLocale()));
  },

  async beginLoginTwoFactorEnrollment(): Promise<TwoFactorEnrollment> {
    if (!demoMode) {
      return request<TwoFactorEnrollment>("/auth/login/two-factor/enrollment", {
        method: "POST",
        body: JSON.stringify({}),
      });
    }
    await pause();
    return {
      id: "demo-login-enrollment",
      secret: "JBSWY3DPEHPK3PXP",
      uri: "otpauth://totp/Humite:owner?secret=JBSWY3DPEHPK3PXP&issuer=Humite&algorithm=SHA1&digits=6&period=30",
      expiresAt: Date.now() + 600_000,
    };
  },

  async confirmLoginTwoFactorEnrollment(id: string, code: string): Promise<LoginTwoFactorConfirmResponse> {
    if (!demoMode) {
      const result = await request<LoginTwoFactorConfirmResponse>("/auth/login/two-factor/confirm", {
        method: "POST",
        body: JSON.stringify({ id, code }),
      });
      csrfToken = undefined;
      return {
        recoveryCodes: result.recoveryCodes,
        user: normalizeSessionUser(result.user),
      };
    }
    await pause();
    const fallbackUser = users[0];
    return {
      recoveryCodes: ["DEMO0001-DEMO0002-DEMO0003-DEMO0004"],
      user: normalizeSessionUser(localizeDemoUser(fallbackUser, getActiveLocale())),
    };
  },

  async cancelLoginTwoFactor(): Promise<void> {
    if (!demoMode) {
      try {
        await request<void>("/auth/login/two-factor/cancel", { method: "POST" });
      } finally {
        csrfToken = undefined;
      }
      return;
    }
    await pause(50);
  },

  async setupOwner(input: { username: string; displayName: string; password: string }): Promise<SessionUser> {
    if (!demoMode) {
      const session = await request<SessionUser>("/auth/setup", { method: "POST", body: JSON.stringify(input) });
      csrfToken = undefined;
      return normalizeSessionUser(session);
    }
    await pause();
    if (input.password.length < 12) throw new Error(translate(getActiveLocale(), "errors.demoSetupPasswordTooShort"));
    return {
      id: "user-owner",
      username: input.username,
      displayName: input.displayName,
      role: "OWNER",
      mustChangePassword: false,
      preferredLanguage: null,
    };
  },

  async logout(): Promise<void> {
    if (!demoMode) {
      try {
        await request("/auth/logout", { method: "POST" });
      } catch (reason) {
        if (!(reason instanceof ApiRequestError && reason.status === 401)) throw reason;
      }
      csrfToken = undefined;
      return;
    }
    await pause(80);
  },

  async updateProfile(input: { username: string; displayName: string; currentPassword: string }): Promise<SessionUser> {
    const result = await request<SessionUser>("/auth/profile", { method: "PUT", body: JSON.stringify(input) });
    csrfToken = undefined;
    return normalizeSessionUser(result);
  },

  async updateLanguagePreference(preferredLanguage: AppLocale | null): Promise<SessionUser> {
    const normalized = normalizeAppLocale(preferredLanguage);
    if (!demoMode) {
      const session = await request<SessionUser>("/auth/preferences", {
        method: "PUT",
        body: JSON.stringify({ preferredLanguage: normalized }),
      });
      return {
        ...session,
        preferredLanguage: normalizeAppLocale(session.preferredLanguage),
      };
    }
    await pause(60);
    const current = demoSessionUser();
    if (!current) {
      throw new ApiRequestError(translate(getActiveLocale(), "errors.demoAuthRequired"), 401, "AUTH_REQUIRED");
    }
    users = users.map((user) => (user.id === current.id ? { ...user, preferredLanguage: normalized } : user));
    return { ...current, preferredLanguage: normalized };
  },

  async changePassword(input: ChangePasswordInput): Promise<SessionUser> {
    if (!demoMode) {
      const session = await request<SessionUser>("/auth/password", { method: "PUT", body: JSON.stringify(input) });
      return normalizeSessionUser(session);
    }
    await pause();
    const locale = getActiveLocale();
    const current = demoSessionUser();
    if (!current) throw new Error(translate(locale, "errors.demoAuthRequired"));
    if (!(current.mustChangePassword && current.canChangePasswordWithoutCurrent) && !input.currentPassword?.trim()) {
      throw new Error(translate(locale, "errors.demoCurrentPasswordRequired"));
    }
    if (input.newPassword.length < 12) throw new Error(translate(locale, "errors.demoNewPasswordTooShort"));
    users = users.map((user) => user.id === current.id ? { ...user, mustChangePassword: false } : user);
    return { ...current, mustChangePassword: false, canChangePasswordWithoutCurrent: false };
  },

  async catalogRevision(signal?: AbortSignal): Promise<{ userId: string; revision: number; readingUpdatedAt?: string | null }> {
    if (!demoMode) return request("/books/revision", { signal });
    const snapshot = JSON.stringify(books);
    let revision = 2166136261;
    for (let index = 0; index < snapshot.length; index++) revision = Math.imul(revision ^ snapshot.charCodeAt(index), 16777619);
    return { userId: users[0]?.id ?? "demo", revision: revision >>> 0, readingUpdatedAt: null };
  },

  async listBooks(input: { q?: string; format?: "EPUB" | "PDF"; categoryId?: string; subjectCode?: string; sort?: "recent" | "title" | "author"; cursor?: string; limit?: number; signal?: AbortSignal } = {}): Promise<BookPage> {
    if (!demoMode) {
      const params = new URLSearchParams({ limit: String(input.limit ?? 36) });
      if (input.q) params.set("q", input.q);
      if (input.format) params.set("format", input.format);
      if (input.categoryId) params.set("categoryId", input.categoryId);
      if (input.subjectCode) params.set("subjectCode", input.subjectCode);
      if (input.sort) params.set("sort", input.sort.toUpperCase());
      if (input.cursor) params.set("cursor", input.cursor);
      return request(`/books?${params.toString()}`, { signal: input.signal });
    }
    await pause(120);
    const locale = getActiveLocale();
    if (input.signal?.aborted) throw new DOMException(translate(locale, "errors.demoRequestAborted"), "AbortError");
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    const filtered = books
      .filter((book) => book.status === "AVAILABLE")
      .map((book) => withDemoBookState(localizeDemoBook(book, locale)))
      .filter((book) => matchesThema(book.subjectCodes, input.subjectCode)
      && (!input.format || book.format === input.format)
      && (!input.categoryId || categories.some((category) => category.id === input.categoryId && category.bookIds.includes(book.id)))
      && (!query || toLocaleLower(`${book.title} ${book.author} ${book.tags.join(" ")}`, locale).includes(query)));
    filtered.sort((left, right) => {
      if (input.sort === "title") return compareLocaleText(left.title, right.title, locale);
      if (input.sort === "author") return compareLocaleText(left.author, right.author, locale);
      return right.addedAt.localeCompare(left.addedAt);
    });
    const offset = Math.max(0, Number(input.cursor ?? 0) || 0);
    const limit = input.limit ?? 36;
    const items = filtered.slice(offset, offset + limit);
    return { items, nextCursor: offset + limit < filtered.length ? String(offset + limit) : undefined };
  },

  async listCategories(input: { q?: string; signal?: AbortSignal } = {}): Promise<CategoryList> {
    if (!demoMode) {
      const params = new URLSearchParams();
      if (input.q) params.set("q", input.q);
      const suffix = params.size ? `?${params.toString()}` : "";
      return request(`/categories${suffix}`, { signal: input.signal });
    }
    await pause(80);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    return {
      editable: canManageDemo(user),
      items: categories
        .map((category) => demoCategory(category, user))
        .filter((category) => category.bookCount > 0 || Boolean(user))
        .filter((category) => !query || toLocaleLower(`${category.name} ${category.description ?? ""}`, locale).includes(query)),
    };
  },

  async getCategory(id: string): Promise<CategoryDetail> {
    if (!demoMode) return request(`/categories/${id}`);
    await pause(60);
    const locale = getActiveLocale();
    const category = categories.find((candidate) => candidate.id === id);
    if (!category) throw new Error(translate(locale, "errors.demoCategoryNotFound"));
    const result = demoCategory(category, demoSessionUser());
    if (!demoSessionUser() && result.bookCount === 0) throw new Error(translate(locale, "errors.demoCategoryNotFound"));
    return result;
  },

  async listCategoryBooks(input: { id: string; q?: string; format?: "EPUB" | "PDF"; sort?: "recent" | "title" | "author"; cursor?: string; limit?: number; signal?: AbortSignal }): Promise<BrowseBookPage> {
    if (!demoMode) {
      const params = new URLSearchParams({ limit: String(input.limit ?? 36) });
      if (input.q) params.set("q", input.q);
      if (input.format) params.set("format", input.format);
      if (input.sort) params.set("sort", input.sort.toUpperCase());
      if (input.cursor) params.set("cursor", input.cursor);
      return request(`/categories/${input.id}/books?${params.toString()}`, { signal: input.signal });
    }
    await pause(90);
    const locale = getActiveLocale();
    const category = categories.find((candidate) => candidate.id === input.id);
    if (!category) throw new Error(translate(locale, "errors.demoCategoryNotFound"));
    const visibleIds = visibleDemoBookIds(demoSessionUser());
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    const filtered = category.bookIds
      .filter((id) => visibleIds.has(id))
      .map((id) => books.find((book) => book.id === id))
      .filter((book): book is Book => Boolean(book))
      .map((book) => localizeDemoBook(book, locale))
      .filter((book) => !input.format || book.format === input.format)
      .filter((book) => !query || toLocaleLower(`${book.title} ${book.author} ${book.description}`, locale).includes(query));
    filtered.sort((left, right) => {
      if (input.sort === "title") return compareLocaleText(left.title, right.title, locale);
      if (input.sort === "author") return compareLocaleText(left.author, right.author, locale);
      return right.addedAt.localeCompare(left.addedAt);
    });
    const offset = Math.max(0, Number(input.cursor ?? 0) || 0);
    const limit = input.limit ?? 36;
    return {
      items: filtered.slice(offset, offset + limit).map(browseBook),
      nextCursor: offset + limit < filtered.length ? String(offset + limit) : undefined,
    };
  },

  async createCategory(input: { name: string; description?: string }): Promise<CategoryDetail> {
    if (!demoMode) return request("/categories", { method: "POST", body: JSON.stringify(input) });
    await pause(70);
    const locale = getActiveLocale();
    if (!canManageDemo(demoSessionUser())) throw new Error(translate(locale, "errors.demoCategoryManageForbidden"));
    const nameKey = toLocaleLower(input.name.trim(), locale);
    if (
      categories.some((category) => {
        const localizedName = localizeDemoCategory(category, locale).name;
        return toLocaleLower(category.name, locale) === nameKey || toLocaleLower(localizedName, locale) === nameKey;
      })
    ) {
      throw new Error(translate(locale, "errors.demoCategoryExists"));
    }
    const category: DemoCategory = { id: `category-${Date.now()}`, name: input.name.trim(), description: input.description?.trim() || undefined, bookIds: [] };
    markDemoCategoryEdited(category.id);
    categories = [...categories, category];
    return demoCategory(category, demoSessionUser());
  },

  async updateCategory(id: string, input: { name: string; description?: string }): Promise<CategoryDetail> {
    if (!demoMode) return request(`/categories/${id}`, { method: "PATCH", body: JSON.stringify(input) });
    await pause(70);
    const locale = getActiveLocale();
    if (!canManageDemo(demoSessionUser())) throw new Error(translate(locale, "errors.demoCategoryManageForbidden"));
    const index = categories.findIndex((category) => category.id === id);
    if (index < 0) throw new Error(translate(locale, "errors.demoCategoryNotFound"));
    markDemoCategoryEdited(id);
    categories = categories.map((category) => category.id === id ? { ...category, name: input.name.trim(), description: input.description?.trim() || undefined } : category);
    return demoCategory(categories[index], demoSessionUser());
  },

  async deleteCategory(id: string): Promise<void> {
    if (!demoMode) return request(`/categories/${id}`, { method: "DELETE" });
    await pause(70);
    if (!canManageDemo(demoSessionUser())) throw new Error(translate(getActiveLocale(), "errors.demoCategoryManageForbidden"));
    categories = categories.filter((category) => category.id !== id);
  },

  async reorderCategories(categoryIds: string[]): Promise<CategoryList> {
    if (!demoMode) return request("/categories/order", { method: "PUT", body: JSON.stringify({ categoryIds }) });
    await pause(70);
    if (categoryIds.length !== categories.length || new Set(categoryIds).size !== categories.length) {
      throw new Error(translate(getActiveLocale(), "errors.demoCategoryListChanged"));
    }
    const byId = new Map(categories.map((category) => [category.id, category]));
    categories = categoryIds.map((id) => byId.get(id)).filter((category): category is DemoCategory => Boolean(category));
    return this.listCategories();
  },

  async listBookCategories(bookId: string): Promise<CategoryList> {
    if (!demoMode) return request(`/books/${bookId}/categories`);
    await pause(60);
    const user = demoSessionUser();
    return {
      items: categories.filter((category) => category.bookIds.includes(bookId)).map((category) => demoCategory(category, user)),
      editable: canManageDemo(user),
    };
  },

  async replaceBookCategories(bookId: string, categoryIds: string[]): Promise<CategoryList> {
    if (!demoMode) return request(`/books/${bookId}/categories`, { method: "PUT", body: JSON.stringify({ categoryIds }) });
    await pause(70);
    if (!canManageDemo(demoSessionUser())) throw new Error(translate(getActiveLocale(), "errors.demoCategoryManageForbidden"));
    const selected = new Set(categoryIds);
    categories = categories.map((category) => ({
      ...category,
      bookIds: selected.has(category.id)
        ? [...new Set([...category.bookIds, bookId])]
        : category.bookIds.filter((id) => id !== bookId),
    }));
    return this.listBookCategories(bookId);
  },

  async listBooklists(input: { q?: string; signal?: AbortSignal } = {}): Promise<BooklistList> {
    if (!demoMode) {
      const params = new URLSearchParams();
      if (input.q) params.set("q", input.q);
      const suffix = params.size ? `?${params.toString()}` : "";
      return request(`/booklists${suffix}`, { signal: input.signal });
    }
    await pause(80);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    return {
      items: booklists
        .filter((booklist) => canViewDemoBooklist(booklist, user))
        .map((booklist) => demoBooklist(booklist, user))
        .filter((booklist) => !query || toLocaleLower(`${booklist.title} ${booklist.description ?? ""}`, locale).includes(query)),
    };
  },

  async getBooklist(id: string): Promise<BooklistDetail> {
    if (!demoMode) return request(`/booklists/${id}`);
    await pause(60);
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canViewDemoBooklist(booklist, user)) throw new Error(translate(getActiveLocale(), "errors.demoBooklistNotFound"));
    return demoBooklist(booklist, user);
  },

  async listBooklistBooks(input: { id: string; q?: string; format?: "EPUB" | "PDF"; cursor?: string; limit?: number; signal?: AbortSignal }): Promise<BrowseBookPage> {
    if (!demoMode) {
      const params = new URLSearchParams({ limit: String(input.limit ?? 36) });
      if (input.q) params.set("q", input.q);
      if (input.format) params.set("format", input.format);
      if (input.cursor) params.set("cursor", input.cursor);
      return request(`/booklists/${input.id}/books?${params.toString()}`, { signal: input.signal });
    }
    await pause(90);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === input.id);
    if (!booklist || !canViewDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistNotFound"));
    const visibleIds = visibleDemoBookIds(user);
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    const filtered = booklist.bookIds
      .filter((id) => visibleIds.has(id))
      .map((id) => books.find((book) => book.id === id))
      .filter((book): book is Book => Boolean(book))
      .map((book) => localizeDemoBook(book, locale))
      .filter((book) => !input.format || book.format === input.format)
      .filter((book) => !query || toLocaleLower(`${book.title} ${book.author} ${book.description}`, locale).includes(query));
    const offset = Math.max(0, Number(input.cursor ?? 0) || 0);
    const limit = input.limit ?? 36;
    return {
      items: filtered.slice(offset, offset + limit).map(browseBook),
      nextCursor: offset + limit < filtered.length ? String(offset + limit) : undefined,
    };
  },

  async createBooklist(input: { title: string; description?: string; kind: BooklistKind; visibility: BooklistVisibility }): Promise<BooklistDetail> {
    if (!demoMode) return request("/booklists", { method: "POST", body: JSON.stringify(input) });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    if (!user) throw new Error(translate(locale, "errors.demoAuthRequired"));
    if (input.kind === "OFFICIAL" && !canManageDemo(user)) throw new Error(translate(locale, "errors.demoOfficialBooklistForbidden"));
    ensureDemoBooklistTitleAvailable(user.id, input.title);
    const booklist: DemoBooklist = {
      id: `booklist-${Date.now()}`,
      ownerId: user.id,
      ownerDisplayName: user.displayName,
      kind: input.kind,
      visibility: input.visibility,
      title: input.title.trim(),
      description: input.description?.trim() || undefined,
      bookIds: [],
      revision: 0,
      updatedAt: new Date().toISOString(),
    };
    markDemoBooklistEdited(booklist.id);
    booklists = [...booklists, booklist];
    return demoBooklist(booklist, user);
  },

  async updateBooklist(id: string, input: { title: string; description?: string; visibility: BooklistVisibility; revision: number }): Promise<BooklistDetail> {
    if (!demoMode) return request(`/booklists/${id}`, { method: "PATCH", body: JSON.stringify(input) });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canEditDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistEditForbidden"));
    if (booklist.revision !== input.revision) throw new Error(translate(locale, "errors.demoBooklistChanged"));
    if (input.visibility === "PUBLIC") {
      const hidden = booklist.bookIds.filter((bookId) => !displayBookIds.includes(bookId));
      if (hidden.length) throw new Error(translate(locale, "errors.demoBooklistPublicOnlyWithRemoval"));
    }
    ensureDemoBooklistTitleAvailable(booklist.ownerId, input.title, booklist);
    markDemoBooklistEdited(id);
    const updated: DemoBooklist = { ...booklist, title: input.title.trim(), description: input.description?.trim() || undefined, visibility: input.visibility, revision: booklist.revision + 1, updatedAt: new Date().toISOString() };
    booklists = booklists.map((candidate) => candidate.id === id ? updated : candidate);
    return demoBooklist(updated, user);
  },

  async deleteBooklist(id: string, revision: number): Promise<void> {
    if (!demoMode) return request(`/booklists/${id}?revision=${revision}`, { method: "DELETE" });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canEditDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistDeleteForbidden"));
    if (booklist.revision !== revision) throw new Error(translate(locale, "errors.demoBooklistChanged"));
    booklists = booklists.filter((candidate) => candidate.id !== id);
  },

  async addBooklistBooks(id: string, bookIds: string[], revision: number): Promise<BooklistDetail> {
    if (!demoMode) return request(`/booklists/${id}/books`, { method: "POST", body: JSON.stringify({ bookIds, revision }) });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canEditDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistEditForbidden"));
    if (booklist.revision !== revision) throw new Error(translate(locale, "errors.demoBooklistChanged"));
    if (booklist.visibility === "PUBLIC" && bookIds.some((bookId) => !displayBookIds.includes(bookId))) {
      throw new Error(translate(locale, "errors.demoBooklistPublicOnly"));
    }
    const updated: DemoBooklist = { ...booklist, bookIds: [...new Set([...booklist.bookIds, ...bookIds])], revision: booklist.revision + 1, updatedAt: new Date().toISOString() };
    booklists = booklists.map((candidate) => candidate.id === id ? updated : candidate);
    return demoBooklist(updated, user);
  },

  async removeBooklistBook(id: string, bookId: string, revision: number): Promise<BooklistDetail> {
    if (!demoMode) return request(`/booklists/${id}/books/${bookId}?revision=${revision}`, { method: "DELETE" });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canEditDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistEditForbidden"));
    if (booklist.revision !== revision) throw new Error(translate(locale, "errors.demoBooklistChanged"));
    const updated: DemoBooklist = { ...booklist, bookIds: booklist.bookIds.filter((candidate) => candidate !== bookId), revision: booklist.revision + 1, updatedAt: new Date().toISOString() };
    booklists = booklists.map((candidate) => candidate.id === id ? updated : candidate);
    return demoBooklist(updated, user);
  },

  async reorderBooklistBooks(id: string, bookIds: string[], revision: number): Promise<BooklistDetail> {
    if (!demoMode) return request(`/booklists/${id}/order`, { method: "PUT", body: JSON.stringify({ bookIds, revision }) });
    await pause(70);
    const locale = getActiveLocale();
    const user = demoSessionUser();
    const booklist = booklists.find((candidate) => candidate.id === id);
    if (!booklist || !canEditDemoBooklist(booklist, user)) throw new Error(translate(locale, "errors.demoBooklistEditForbidden"));
    if (booklist.revision !== revision || bookIds.length !== booklist.bookIds.length || new Set(bookIds).size !== bookIds.length || booklist.bookIds.some((bookId) => !bookIds.includes(bookId))) {
      throw new Error(translate(locale, "errors.demoBooklistChanged"));
    }
    const updated: DemoBooklist = { ...booklist, bookIds: [...bookIds], revision: booklist.revision + 1, updatedAt: new Date().toISOString() };
    booklists = booklists.map((candidate) => candidate.id === id ? updated : candidate);
    return demoBooklist(updated, user);
  },

  async listDisplayBooks(input: { q?: string; categoryId?: string; subjectCode?: string; format?: "EPUB" | "PDF"; sort?: "recent" | "title" | "author"; cursor?: string; limit?: number; signal?: AbortSignal } = {}): Promise<DisplayBookPage> {
    if (!demoMode) {
      const params = new URLSearchParams({ limit: String(input.limit ?? 36) });
      if (input.q) params.set("q", input.q);
      if (input.categoryId) params.set("categoryId", input.categoryId);
      if (input.subjectCode) params.set("subjectCode", input.subjectCode);
      if (input.format) params.set("format", input.format);
      if (input.sort) params.set("sort", input.sort.toUpperCase());
      if (input.cursor) params.set("cursor", input.cursor);
      return request(`/display-books?${params.toString()}`, { signal: input.signal });
    }
    await pause(100);
    const locale = getActiveLocale();
    if (input.signal?.aborted) throw new DOMException(translate(locale, "errors.demoRequestAborted"), "AbortError");
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    let displayed = displayBookIds
      .map((id, index) => {
        const found = books.find((candidate) => candidate.id === id);
        return { book: found ? localizeDemoBook(found, locale) : undefined, index };
      })
      .filter((item): item is { book: Book; index: number } => Boolean(item.book))
      .filter(({ book }) => (!input.categoryId || categories.some((category) => category.id === input.categoryId && category.bookIds.includes(book.id)))
        && matchesThema(book.subjectCodes, input.subjectCode)
      && (!input.format || book.format === input.format)
        && (!query || toLocaleLower(`${book.title} ${book.author} ${book.tags.join(" ")}`, locale).includes(query)));
    if (input.sort) {
      displayed = [...displayed].sort((left, right) => {
        if (input.sort === "title") return compareLocaleText(left.book.title, right.book.title, locale);
        if (input.sort === "author") return compareLocaleText(left.book.author, right.book.author, locale);
        return right.book.addedAt.localeCompare(left.book.addedAt) || left.book.id.localeCompare(right.book.id);
      });
    }
    const offset = Math.max(0, Number(input.cursor ?? 0) || 0);
    const limit = input.limit ?? 36;
    const items = displayed.slice(offset, offset + limit).map(({ book, index }) => displayBook(book, index + 1));
    return { items, nextCursor: offset + limit < displayed.length ? String(offset + limit) : undefined, revision: displayRevision };
  },

  async getDisplayBook(id: string): Promise<DisplayBook> {
    if (!demoMode) return request(`/display-books/${id}`);
    await pause(60);
    const locale = getActiveLocale();
    const index = displayBookIds.indexOf(id);
    if (index < 0) throw new Error(translate(locale, "errors.demoDisplayBookNotPublic"));
    const book = books.find((candidate) => candidate.id === id);
    if (!book) throw new Error(translate(locale, "errors.demoBookNotFound"));
    return displayBook(localizeDemoBook(book, locale), index + 1);
  },

  async getDisplayBookMetadata(bookId: string): Promise<PublicBookMetadata> {
    if (!demoMode) return request(`/display-books/${bookId}/metadata`);
    await api.getDisplayBook(bookId);
    const metadata = resolveDemoBookMetadata(bookId, getActiveLocale());
    return {
      id: metadata.id,
      title: metadata.title,
      subtitle: metadata.subtitle,
      authors: metadata.authors,
      translators: metadata.translators,
      language: metadata.language,
      publisher: metadata.publisher,
      publishedDate: metadata.publishedDate,
      isbn: metadata.isbn,
      identifiers: metadata.identifiers,
      rating: metadata.rating,
      description: metadata.description,
      series: metadata.series,
      seriesIndex: metadata.seriesIndex,
      tags: metadata.tags,
      subjectCodes: metadata.subjectCodes,
      coverUrl: `/api/v1/display-books/${bookId}/cover`,
      sources: metadata.sources,
      authorBiography: metadata.authorBiography,
      tableOfContents: metadata.tableOfContents,
      knowledgeTerms: metadata.knowledgeTerms,
    };
  },

  async getDisplayBookBibliographySource(bookId: string, signal?: AbortSignal): Promise<{ description?: string; authorBiography?: string; tableOfContents?: string; subjectCodes?: string[] }> {
    if (!demoMode) return request(`/display-books/${bookId}/bibliography-source`, { signal });
    await api.getDisplayBook(bookId);
    return {};
  },

  async addDisplayBook(bookId: string, revision: number): Promise<DisplayBook> {
    if (!demoMode) return request("/display-books", { method: "POST", body: JSON.stringify({ bookId, revision }) });
    await pause(80);
    const locale = getActiveLocale();
    if (revision !== displayRevision) throw new Error(translate(locale, "errors.demoDisplayListChanged"));
    if (!books.some((book) => book.id === bookId && book.status === "AVAILABLE")) throw new Error(translate(locale, "errors.demoDisplayBookUnavailable"));
    if (!displayBookIds.includes(bookId)) { displayBookIds = [...displayBookIds, bookId]; displayRevision += 1; }
    const book = books.find((candidate) => candidate.id === bookId)!;
    return displayBook(localizeDemoBook(book, locale), displayBookIds.indexOf(bookId) + 1);
  },

  async removeDisplayBook(bookId: string, revision: number): Promise<void> {
    if (!demoMode) return request(`/display-books/${bookId}?revision=${revision}`, { method: "DELETE" });
    await pause(80);
    if (revision !== displayRevision) throw new Error(translate(getActiveLocale(), "errors.demoDisplayListChanged"));
    if (displayBookIds.includes(bookId)) { displayBookIds = displayBookIds.filter((id) => id !== bookId); displayRevision += 1; }
  },

  async reorderDisplayBooks(bookIds: string[], revision: number): Promise<DisplayBookPage> {
    if (!demoMode) return request("/display-books/order", { method: "PUT", body: JSON.stringify({ bookIds, revision }) });
    await pause(80);
    if (revision !== displayRevision || bookIds.length !== displayBookIds.length || new Set(bookIds).size !== displayBookIds.length
      || displayBookIds.some((id) => !bookIds.includes(id))) throw new Error(translate(getActiveLocale(), "errors.demoDisplayListChanged"));
    displayBookIds = [...bookIds];
    displayRevision += 1;
    return this.listDisplayBooks();
  },

  async getBook(id: string): Promise<Book> {
    if (!demoMode) return request(`/books/${id}`);
    await pause(80);
    const locale = getActiveLocale();
    const book = books.find((candidate) => candidate.id === id);
    if (!book) throw new Error(translate(locale, "errors.demoBookNotFound"));
    return withDemoBookState(localizeDemoBook(book, locale));
  },

  async getReadingPosition(bookId: string): Promise<ReadingPosition | null> {
    const checkpoint = pendingPosition(bookId);
    if(checkpoint) return {bookId,locator:checkpoint.locator,progress:checkpoint.progress,deviceId:"web",updatedAt:new Date().toISOString()};
    if (!demoMode) return (await request<ReadingPosition | undefined>(`/books/${bookId}/position`)) ?? null;
    await pause(40);
    return readingPositions.get(bookId) ?? null;
  },

  async saveReadingPosition(bookId: string, locator: string, progress: number): Promise<ReadingPosition> {
    const normalizedProgress = Math.max(0, Math.min(1, progress));
    if (!demoMode) return persistPosition(bookId, locator, normalizedProgress, () => request<ReadingPosition>(`/books/${bookId}/position`, {
      method: "PUT",
      body: JSON.stringify({ locator, progress: normalizedProgress, deviceId: "web" }),
    }));
    const position: ReadingPosition = {
      bookId,
      locator,
      progress: normalizedProgress,
      deviceId: "web-demo",
      updatedAt: new Date().toISOString(),
    };
    readingPositions.set(bookId, position);
    return position;
  },

  async getReadingOverview(signal?: AbortSignal): Promise<ReadingOverview> {
    if (!demoMode) return request("/reading-overview", { signal });
    await pause(40);
    const locale = getActiveLocale();
    const stats = demoWeeklyReadingStats();
    const today = localDateKey(new Date());
    const start = new Date(`${stats.weekStart}T00:00:00`).getTime();
    const end = new Date(`${stats.weekEnd}T00:00:00`); end.setDate(end.getDate() + 1);
    const featuredRaw = books.filter(book => book.status === "AVAILABLE" && new Date(book.addedAt).getTime() >= start && new Date(book.addedAt).getTime() < end.getTime())
      .sort((a, b) => b.addedAt.localeCompare(a.addedAt))[0] ?? null;
    const featuredBook = featuredRaw ? localizeDemoBook(featuredRaw, locale) : null;
    const recentReading = [...readingPositions.values()]
      .filter(position => position.locator.trim() && books.some(book => book.id === position.bookId && book.status === "AVAILABLE"))
      .sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "") || b.bookId.localeCompare(a.bookId))
      .slice(0, 3).map(position => ({ book: localizeDemoBook(books.find(book => book.id === position.bookId)!, locale), position }));
    return { today, featuredBook, recentReading, stats };
  },

  async recordReadingTime(bookId: string, seconds: number): Promise<WeeklyReadingStats> {
    const normalizedSeconds = Math.max(1, Math.min(60, Math.round(seconds)));
    if (!demoMode) return trackSessionSave(request<WeeklyReadingStats>(`/books/${bookId}/reading-time`, {
      method: "POST",
      body: JSON.stringify({ seconds: normalizedSeconds }),
    }));
    const date = localDateKey(new Date());
    readingTimeDaily.set(date, Math.min(86_400, (readingTimeDaily.get(date) ?? 0) + normalizedSeconds));
    return demoWeeklyReadingStats();
  },

  async getBookBibliographySource(bookId: string, signal?: AbortSignal): Promise<{ description?: string; authorBiography?: string; tableOfContents?: string; subjectCodes?: string[] }> {
    if (!demoMode) return request(`/books/${bookId}/bibliography-source`, { signal });
    return {};
  },

  async getBookMetadata(bookId: string): Promise<BookMetadata> {
    if (!demoMode) return request(`/books/${bookId}/metadata`);
    await pause(80);
    return resolveDemoBookMetadata(bookId, getActiveLocale());
  },

  async updateBookStatus(bookId: string, input: BookStatusInput): Promise<BookStatus> {
    if (!demoMode) return request(`/books/${bookId}/status`, {
      method: "PATCH",
      body: JSON.stringify(input),
    });
    await pause(80);
    const locale = getActiveLocale();
    const book = books.find((candidate) => candidate.id === bookId);
    if (!book) throw new ApiRequestError(translate(locale, "errors.demoBookNotFound"), 404, "BOOK_NOT_FOUND");
    const currentState = getDemoBookState(bookId);
    const nextState = {
      isRead: input.isRead ?? currentState.isRead,
      archived: input.archived ?? currentState.archived,
    };
    if (input.isRead !== undefined || input.archived !== undefined) {
      demoUserBookStates.set(demoBookStateKey(bookId), nextState);
    }
    if (input.publiclyVisible !== undefined) {
      displayBookIds = input.publiclyVisible
        ? [...new Set([...displayBookIds, bookId])]
        : displayBookIds.filter((id) => id !== bookId);
      displayRevision += 1;
    }
    return {
      bookId,
      isRead: nextState.isRead,
      archived: nextState.archived,
      publiclyVisible: displayBookIds.includes(bookId),
    };
  },

  async updateBookMetadata(
    book: Book,
    input: Omit<BookMetadata, "id" | "coverCacheKey" | "coverUrl"> & {
      writeBack: boolean;
      manualFields?: string[];
      confirmFileConflicts?: boolean;
    },
  ): Promise<{ metadata: BookMetadata; writeBackPreview?: FileOperationPreview; writeBackOperation?: FileOperation }> {
    if (!demoMode) return request(`/books/${book.id}/metadata`, {
      method: "PATCH",
      body: JSON.stringify({ ...input, bookFileId: book.fileId, expectedFingerprint: book.fingerprint }),
    });
    await pause(160);
    const locale = getActiveLocale();
    const rawBook = books.find((candidate) => candidate.id === book.id);
    if (!rawBook) throw new ApiRequestError(translate(locale, "errors.demoBookNotFound"), 404, "BOOK_NOT_FOUND");
    const currentBook = localizeDemoBook(rawBook, locale);
    const nextTitle = input.title.trim();
    const titleChanged = nextTitle.length > 0 && nextTitle !== currentBook.title;
    const renameTargetPath = titleChanged ? demoRenameTarget(currentBook, nextTitle) : undefined;
    const hasRenameConflict = Boolean(renameTargetPath?.includes("已存在"));
    if (hasRenameConflict && !input.confirmFileConflicts) {
      const conflicts: FileConflict[] = [{
        code: "TARGET_EXISTS",
        message: translate(locale, "errors.demoTargetExists"),
        path: renameTargetPath,
      }];
      throw new ApiRequestError(conflicts[0].message, 409, "FILE_OPERATION_CONFLICT", undefined, undefined, undefined, conflicts);
    }

    const previousMetadata = resolveDemoBookMetadata(book.id, locale);
    const hasManualFields = input.manualFields !== undefined;
    const manualFields = input.manualFields ?? [];
    let normalizedIdentifiers = previousMetadata.identifiers ?? [];
    let normalizedIsbn = previousMetadata.isbn?.trim() || undefined;
    if (hasManualFields ? manualFields.includes("identifiers") : input.identifiers !== undefined) {
      normalizedIdentifiers = normalizeBookIdentifiers(input.identifiers);
      const firstIsbn = normalizedIdentifiers.find((entry) => entry.type.toUpperCase() === "ISBN" && entry.value)?.value;
      normalizedIsbn = firstIsbn || undefined;
    } else if (hasManualFields ? manualFields.includes("isbn") : input.isbn !== undefined) {
      normalizedIsbn = input.isbn?.trim() || undefined;
      normalizedIdentifiers = syncIsbnInIdentifiers(normalizedIdentifiers, normalizedIsbn);
    }
    const normalizedRating = (hasManualFields ? manualFields.includes("rating") : input.rating !== undefined)
      ? normalizeBookRating(input.rating)
      : previousMetadata.rating;

    markDemoBookEdited(book.id);
    let nextRelativePath = currentBook.relativePath;
    if (titleChanged && renameTargetPath && !hasRenameConflict) {
      const prefix = `${currentBook.libraryRoot}/`;
      nextRelativePath = renameTargetPath.startsWith(prefix) ? renameTargetPath.slice(prefix.length) : renameTargetPath;
      markDemoBookRenamed(book.id);
    }

    books = books.map((candidate) => candidate.id === book.id ? {
      ...candidate,
      title: nextTitle || candidate.title,
      author: input.authors.join(" / "),
      series: input.series,
      description: input.description ?? "",
      tags: input.tags,
      subjectCodes: input.subjectCodes ?? [],
      relativePath: nextRelativePath,
    } : candidate);

    if (input.publiclyVisible !== undefined) {
      displayBookIds = input.publiclyVisible ? [...new Set([...displayBookIds, book.id])] : displayBookIds.filter((id) => id !== book.id);
      displayRevision++;
    }

    const savedOverride: DemoBookMetadataOverride = {
      title: nextTitle || currentBook.title,
      subtitle: input.subtitle,
      authors: [...input.authors],
      translators: [...input.translators],
      language: input.language,
      publisher: input.publisher,
      publishedDate: input.publishedDate,
      isbn: normalizedIsbn ?? "",
      identifiers: normalizedIdentifiers,
      rating: normalizedRating,
      description: input.description,
      series: input.series,
      seriesIndex: input.seriesIndex,
      tags: [...input.tags],
      subjectCodes: input.subjectCodes ?? [],
      knowledgeTerms: input.knowledgeTerms ?? previousMetadata.knowledgeTerms,
      knowledgeDraft: input.knowledgeDraft ?? previousMetadata.knowledgeDraft,
      authorBiography: input.authorBiography,
      tableOfContents: input.tableOfContents,
      sources: { ...input.sources },
    };
    demoBookMetadataOverrides.set(book.id, savedOverride);

    const metadata = resolveDemoBookMetadata(book.id, locale);
    let writeBackPreview: FileOperationPreview | undefined;
    let writeBackOperation: FileOperation | undefined;
    if (input.writeBack) {
      const updatedBook = withDemoBookState(localizeDemoBook(books.find((candidate) => candidate.id === book.id)!, locale));
      writeBackPreview = await this.previewFileOperation(updatedBook, "WRITE_METADATA");
      if (writeBackPreview.conflicts.length === 0) {
        writeBackOperation = {
          id: randomId(),
          type: "WRITE_METADATA",
          status: "SUCCEEDED",
          sourcePath: writeBackPreview.sourcePath,
          targetPath: writeBackPreview.targetPath,
          createdAt: new Date().toISOString(),
          stage: translate(locale, "errors.demoUploadVerifiedStage"),
        };
        operations = [writeBackOperation, ...operations];
      }
    }
    return { metadata, writeBackPreview, writeBackOperation };
  },

  async updateBookCover(bookId: string, cover: Blob): Promise<void> {
    return request(`/books/${bookId}/cover`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: cover });
  },

  async resetBookCover(bookId: string): Promise<void> {
    return request(`/books/${bookId}/cover`, { method: "DELETE" });
  },

  async listUsers(): Promise<ManagedUser[]> {
    if (!demoMode) return request<{ items: ManagedUser[] }>("/users").then((result) => result.items);
    await pause();
    const locale = getActiveLocale();
    return users.map((user) => localizeDemoUser(user, locale));
  },

  updateDemoUserRole(userId: string, role: UserRole): ManagedUser | null {
    const existing = users.find((candidate) => candidate.id === userId);
    if (!existing) return null;
    const updated: ManagedUser = { ...existing, role };
    users = users.map((candidate) => (candidate.id === userId ? updated : candidate));
    return localizeDemoUser(updated, getActiveLocale());
  },

  async createUser(input: { username: string; displayName: string; role: UserRole }): Promise<{ user: ManagedUser; temporaryPassword: string }> {
    if (!demoMode) return request("/users", { method: "POST", body: JSON.stringify(input) });
    await pause();
    if (users.some((user) => user.username === input.username)) throw new Error(translate(getActiveLocale(), "errors.demoUserExists"));
    const user: ManagedUser = {
      id: randomId(),
      ...input,
      status: "ACTIVE",
      mustChangePassword: true,
      preferredLanguage: null,
      createdAt: new Date().toISOString(),
    };
    users = [user, ...users];
    return { user, temporaryPassword: "Humite-Temp-7M2K!" };
  },

  async toggleUser(userId: string): Promise<ManagedUser> {
    if (!demoMode) return request(`/users/${userId}/status`, { method: "PATCH" });
    await pause();
    const user = users.find((candidate) => candidate.id === userId);
    if (!user || user.role === "OWNER") throw new Error(translate(getActiveLocale(), "errors.demoOwnerDisableForbidden"));
    const updated = { ...user, status: user.status === "ACTIVE" ? "DISABLED" as const : "ACTIVE" as const };
    users = users.map((candidate) => candidate.id === userId ? updated : candidate);
    return localizeDemoUser(updated, getActiveLocale());
  },

  async resetTemporaryPassword(userId: string): Promise<{ username: string; temporaryPassword: string }> {
    if (!demoMode) return request(`/users/${userId}/temporary-password`, { method: "POST" });
    await pause();
    const user = users.find((candidate) => candidate.id === userId);
    if (!user || user.role === "OWNER") throw new Error(translate(getActiveLocale(), "errors.demoOwnerResetForbidden"));
    users = users.map((candidate) => candidate.id === userId ? { ...candidate, mustChangePassword: true } : candidate);
    return { username: user.username, temporaryPassword: "Humite-Reset-8Q4N!" };
  },

  async revokeUserSessions(userId: string): Promise<void> {
    if (!demoMode) return request(`/users/${userId}/sessions/revoke`, { method: "POST" });
    await pause();
  },

  async deleteUser(userId: string): Promise<void> {
    if (!demoMode) return request(`/users/${userId}`, { method: "DELETE" });
    await pause();
    const user = users.find((candidate) => candidate.id === userId);
    if (!user) throw new Error(translate(getActiveLocale(), "settings.users.deleteDialog.userNotFound"));
    if (user.role === "OWNER") throw new Error(translate(getActiveLocale(), "errors.demoOwnerDeleteForbidden"));
    users = users.filter((candidate) => candidate.id !== userId);
  },

  async previewFileOperation(book: Book, type: FileOperationType, targetPath?: string, targetRootId?: string): Promise<FileOperationPreview> {
    const locale = getActiveLocale();
    if (type === "MOVE") throw new Error(translate(locale, "errors.demoMoveUnsupported"));
    if (!demoMode) return request("/file-operations/preview", {
      method: "POST",
      body: JSON.stringify({ bookFileId: book.fileId ?? book.id, type, targetPath, targetRootId, expectedFingerprint: book.fingerprint }),
    }, { timeoutMs: 12_000 });
    await pause();
    const normalizedTarget = type === "RENAME" && targetPath
      ? demoRenameTarget(book, targetPath)
      : targetPath?.replaceAll("//", "/").trim();
    return {
      previewToken: randomId(),
      type,
      sourcePath: `${book.libraryRoot}/${book.relativePath}`,
      targetPath: normalizedTarget,
      requiredBytes: 0,
      expectedFingerprint: book.fingerprint,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      conflicts: normalizedTarget?.includes("已存在") ? [{ code: "TARGET_EXISTS", message: translate(locale, "errors.demoTargetExists"), path: normalizedTarget }] : [],
      warnings: type === "TRASH"
        ? [translate(locale, "errors.demoTrashWarning")]
        : type === "WRITE_METADATA"
            ? [translate(locale, "errors.demoWriteMetadataWarning")]
            : [],
    };
  },

  async previewRecycleOperation(entry: RecycleBinEntry, type: "RESTORE" | "PURGE"): Promise<FileOperationPreview> {
    if (!demoMode) return request("/file-operations/preview", {
      method: "POST",
      body: JSON.stringify({ recycleBinEntryId: entry.id, type, expectedFingerprint: entry.fingerprint }),
    }, { timeoutMs: 12_000 });
    await pause();
    const locale = getActiveLocale();
    return {
      previewToken: randomId(),
      type,
      sourcePath: entry.trashPath,
      targetPath: type === "RESTORE" ? entry.originalPath : undefined,
      requiredBytes: 0,
      expectedFingerprint: entry.fingerprint,
      expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      conflicts: [],
      warnings: type === "RESTORE"
        ? [translate(locale, "errors.demoRestoreWarning")]
        : [translate(locale, "errors.demoPurgeWarning")],
    };
  },

  async executeFileOperation(preview: FileOperationPreview): Promise<FileOperation> {
    const locale = getActiveLocale();
    if (preview.type === "MOVE") throw new Error(translate(locale, "errors.demoMoveUnsupported"));
    if (!demoMode) return request("/file-operations", {
      method: "POST",
      headers: { "Idempotency-Key": `preview:${preview.previewToken}` },
      body: JSON.stringify({ previewToken: preview.previewToken, expectedFingerprint: preview.expectedFingerprint }),
    }, { timeoutMs: preview.type === "RENAME" ? 40_000 : 12_000 });
    await pause(400);
    const book = books
      .map((candidate) => localizeDemoBook(candidate, locale))
      .find((candidate) => `${candidate.libraryRoot}/${candidate.relativePath}` === preview.sourcePath);
    if (book && preview.type === "RENAME" && preview.targetPath) {
      markDemoBookRenamed(book.id);
      const prefix = `${book.libraryRoot}/`;
      const relativePath = preview.targetPath.startsWith(prefix) ? preview.targetPath.slice(prefix.length) : preview.targetPath;
      books = books.map((candidate) => candidate.id === book.id ? { ...candidate, relativePath } : candidate);
    }
    if (book && preview.type === "TRASH") {
      books = books.map((candidate) => candidate.id === book.id ? { ...candidate, status: "TRASHED" } : candidate);
      recycleBin = [{
        id: randomId(),
        bookId: book.id,
        bookTitle: book.title,
        bookAuthor: book.author,
        format: book.format,
        coverUrl: book.coverUrl,
        originalPath: preview.sourcePath,
        trashPath: `.humite-trash/${randomId()}/${book.relativePath.split("/").at(-1)}`,
        sizeBytes: 8_842_122,
        deletedBy: locale === "en" ? "Lin" : "林",
        deletedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60_000).toISOString(),
        fingerprint: book.fingerprint,
      }, ...recycleBin];
    }
    const operation: FileOperation = {
      id: randomId(),
      type: preview.type,
      status: "SUCCEEDED",
      sourcePath: preview.sourcePath,
      targetPath: preview.targetPath,
      createdAt: new Date().toISOString(),
      stage: translate(locale, "errors.demoUploadVerifiedStage"),
    };
    operations = [operation, ...operations];
    return operation;
  },

  async listFileTaskHistoryPage(page = 0, pageSize = 10): Promise<FileTaskHistoryPage> {
    if (!demoMode) return request(`/file-task-history?page=${page}&pageSize=${pageSize}`);
    await pause();
    const unknownTitle = translate(getActiveLocale(), "errors.demoUnknownBook");
    const items = operations.map((operation) => {
      const originalFilename = operation.sourcePath.split(/[\\/]/).filter(Boolean).at(-1) ?? null;
      return {
        id: operation.id,
        type: "FILE_OPERATION" as const,
        action: operation.type,
        status: operation.status,
        title: originalFilename?.replace(/\.(epub|pdf)$/i, "") || unknownTitle,
        originalFilename,
        createdAt: operation.createdAt,
        updatedAt: operation.createdAt,
        stage: operation.stage ?? null,
      };
    });
    return { items: items.slice(page * pageSize, (page + 1) * pageSize), total: items.length };
  },

  async listRecycleBin(): Promise<RecycleBinEntry[]> {
    if (!demoMode) return request<{ items: RecycleBinEntry[] }>("/recycle-bin").then((result) => result.items);
    await pause();
    const locale = getActiveLocale();
    return recycleBin.map((entry) => localizeDemoRecycleEntry(entry, locale));
  },

  async registrationStatus(): Promise<{ registrationEnabled: boolean }> { return request("/auth/registration-status"); },
  async securitySettings(): Promise<{ registrationEnabled: boolean }> { return request("/users/security-settings"); },
  async updateSecuritySettings(registrationEnabled: boolean): Promise<{ registrationEnabled: boolean }> {
    return request("/users/security-settings", {method:"PUT",body:JSON.stringify({registrationEnabled})});
  },
  async register(input: { username: string; displayName: string; password: string }): Promise<{registered:boolean}> {
    return request("/auth/register",{method:"POST",body:JSON.stringify(input)});
  },

  async listLoginLogs(page: number, size = 20): Promise<{ items: { id: string; actorId: string | null; subjectId: string; outcome: string; ip: string | null; occurredAt: string }[]; total: number }> {
    return request(`/users/login-logs?page=${page}&size=${size}`);
  },

  async listLibraryRoots(): Promise<LibraryRoot[]> {
    if (!demoMode) return request<{ items: LibraryRoot[] }>("/library-roots").then((result) => result.items);
    await pause();
    return getDemoLibraryRoots(getActiveLocale());
  },

  async listLiveLibraryRoots(): Promise<LibraryRoot[]> {
    return request<{ items: LibraryRoot[] }>("/library-roots").then(result => result.items);
  },

  async listContentStorage(): Promise<ContentStorageArea[]> {
    return request("/library-roots/content-storage");
  },

  async checkLibraryRoots(): Promise<LibraryRoot[]> {
    return request<{ items: LibraryRoot[] }>("/library-roots/check", { method: "POST" }).then(result => result.items);
  },

  async listBookUploads(): Promise<BookUpload[]> {
    return request<{ items: BookUpload[] }>("/book-uploads").then((result) => result.items);
  },

  async precheckBookUpload(input: { fingerprint: string; sizeBytes: number }): Promise<{ match: "NONE" | "CATALOG" | "DRAFT" }> {
    if (demoMode) return { match: "NONE" };
    return request("/book-uploads/precheck", { method: "POST", body: JSON.stringify(input) });
  },

  async createBookUpload(input: { libraryRootId: string; filename: string; sizeBytes: number }): Promise<BookUpload> {
    return request("/book-uploads", { method: "POST", body: JSON.stringify(input) });
  },

  async uploadBookContent(uploadId: string, file: File, onProgress: (progress: number) => void): Promise<BookUpload> {
    const token = await ensureCsrfToken();
    const locale = getActiveLocale();
    return uploadBinary<BookUpload>(`/api/v1/book-uploads/${uploadId}/content`, {
      file, csrfToken: token, onProgress, locale,
      expectedResponse: { id: uploadId, statuses: ["RECEIVING", "INSPECTING", "ENRICHING", "READY_FOR_REVIEW", "COMMITTING", "SUCCEEDED", "DUPLICATE", "FAILED", "CANCELLED", "EXPIRED"] },
      messages: {
        failed: translate(locale, "errors.uploadBookFailed"),
        interrupted: translate(locale, "errors.uploadBookInterrupted"),
        invalidResponse: translate(locale, "errors.uploadBookInvalidResponse"),
        aborted: translate(locale, "errors.uploadAborted"),
      },
    });
  },

  async getBookUpload(uploadId: string): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}`);
  },

  async updateBookUploadMetadata(uploadId: string, draft: BookMetadataDraft, options: { keepalive?: boolean } = {}): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/metadata`, {
      method: "PATCH",
      body: JSON.stringify(draft),
      ...(options.keepalive ? { keepalive: true } : {}),
    });
  },

  async enrichBookUpload(uploadId: string): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/enrich`, { method: "POST" });
  },

  async matchBookUpload(uploadId: string, options: { refresh?: boolean; providerId?: string } = {}): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/match`, {
      method: "POST",
      body: JSON.stringify({ refresh: options.refresh ?? false, ...(options.providerId ? { providerId: options.providerId } : {}) }),
    });
  },

  async aiMatchBookUpload(uploadId: string, providerId?: string): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/ai-match`, {
      method: "POST",
      body: JSON.stringify(providerId ? { providerId } : {}),
    });
  },

  async listMetadataTerms(kind: MetadataTermKind, query = "", signal?: AbortSignal): Promise<{ items: MetadataTerm[] }> {
    if (demoMode) return { items: demoMetadataTerms.filter(term => term.kind === kind
      && `${term.label} ${term.value}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30) };
    return request(`/metadata-terms?${new URLSearchParams({ kind, q: query, limit: "30" })}`, { signal });
  },

  async ensureMetadataTerms(kind: MetadataTermKind, items: MetadataTermInput[]): Promise<{ items: MetadataTerm[] }> {
    if (demoMode) return { items: items.map(item => {
      const key = item.value.normalize("NFKC").trim().toLowerCase();
      const existing = demoMetadataTerms.find(term => term.kind === kind && term.value.normalize("NFKC").trim().toLowerCase() === key);
      if (existing) return existing;
      const term = { ...item, id: randomId(), kind };
      demoMetadataTerms.push(term);
      return term;
    }) };
    return request("/metadata-terms/ensure", { method: "POST", body: JSON.stringify({ kind, items }) });
  },

  async getBookKnowledge(bookId: string, signal?: AbortSignal): Promise<BookKnowledgeDraft> {
    if (demoMode) return { points: [], fingerprint: books.find(book => book.id === bookId)?.fingerprint ?? "", sampledSections: 0, totalSections: 0 };
    return request(`/knowledge/books/${encodeURIComponent(bookId)}`, { signal });
  },

  async listBookKnowledge(signal?: AbortSignal): Promise<BookKnowledge[]> {
    if (demoMode) return [];
    return request<{ items: BookKnowledge[] }>("/knowledge", { signal }).then(result => result.items);
  },

  async generateBookKnowledge(bookId: string): Promise<BookKnowledge[]> {
    if (demoMode) throw new Error(translate(getActiveLocale(), "errors.demoKnowledgeUnsupported"));
    return request<{ items: BookKnowledge[] }>(`/knowledge/books/${encodeURIComponent(bookId)}/generate`, { method: "POST" }, { timeoutMs: 240000 }).then(result => result.items);
  },

  async listAiProviders(): Promise<AiProviderInfo[]> {
    return request<{ items: AiProviderInfo[] }>("/ai/providers").then((result) => result.items);
  },

  async getAiSettings(): Promise<AiSettings> {
    if (!demoMode) return request("/ai/settings");
    await pause(80);
    return localizeDemoAiSettings(structuredClone(demoAiSettings), getActiveLocale());
  },

  async getAiServiceAvailability(): Promise<AiServiceAvailability> {
    if (!demoMode) return request("/ai/status");
    const providers = demoAiSettings.providers;
    return {
      enabled: demoAiSettings.enabled,
      hasConfiguredProvider: providers.some(provider => provider.configured),
      hasEnabledProvider: providers.some(provider => provider.enabled && provider.configured),
    };
  },

  async getMetadataProviderSettings(): Promise<MetadataProviderSettings> {
    if (demoMode) {
      return localizeDemoMetadataProviders(demoMetadataProviders, getActiveLocale());
    }
    return request("/metadata-providers");
  },

  async updateMetadataProviderSettings(input: MetadataProviderSettingsInput): Promise<MetadataProviderSettings> {
    if (demoMode) {
      demoMetadataProviders = { providers: demoMetadataProviders.providers.map(provider => ({ ...provider, enabled: provider.available && (input.providers.find(item => item.id === provider.id)?.enabled ?? provider.enabled) })) };
      return localizeDemoMetadataProviders(demoMetadataProviders, getActiveLocale());
    }
    return request("/metadata-providers", { method: "PUT", body: JSON.stringify(input) });
  },

  async updateAiSettings(input: AiSettingsInput): Promise<AiSettings> {
    if (!demoMode) return request("/ai/settings", { method: "PUT", body: JSON.stringify(input) });
    await pause(100);
    const providers = input.providers.map((provider) => {
      const previous = demoAiSettings.providers.find((item) => item.id === provider.id);
      const apiKeyConfigured = provider.clearApiKey ? false : Boolean(provider.apiKey?.trim()) || Boolean(previous?.apiKeyConfigured);
      return { ...provider, configured: provider.enabled && (apiKeyConfigured || provider.baseUrl.includes("127.0.0.1") || provider.baseUrl.includes("localhost")), available: input.enabled && provider.enabled && (apiKeyConfigured || provider.baseUrl.includes("127.0.0.1") || provider.baseUrl.includes("localhost")), apiKeyConfigured };
    });
    demoAiSettings = { enabled: input.enabled, autoMatch: input.autoMatch, maxCandidates: input.maxCandidates, timeoutSeconds: input.timeoutSeconds, providers };
    return localizeDemoAiSettings(structuredClone(demoAiSettings), getActiveLocale());
  },

  async listAiProviderModels(input: { id: string; type: string; baseUrl: string; apiKey?: string }): Promise<AiProviderModelsResult> {
    if (!demoMode) return request("/ai/models", { method: "POST", body: JSON.stringify(input) });
    await pause(80);
    if (!input.baseUrl.trim()) return { models: [], source: "demo" };
    return { models: [...(DEMO_AI_MODELS[input.id] ?? [])], source: "demo" };
  },

  async uploadBookCover(uploadId: string, cover: Blob): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/cover`, { method: "PUT", headers: { "Content-Type": "image/jpeg" }, body: cover });
  },

  async selectBookUploadCover(uploadId: string, candidateId: string): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/cover-selection`, { method: "POST", body: JSON.stringify({ candidateId }) });
  },

  async commitBookUpload(uploadId: string, publishToDisplay = true): Promise<BookUpload> {
    return request(`/book-uploads/${uploadId}/commit`, {
      method: "POST",
      headers: { "Idempotency-Key": `upload:${uploadId}` },
      body: JSON.stringify({ publishToDisplay }),
    });
  },

  async cancelBookUpload(uploadId: string): Promise<void> {
    return request(`/book-uploads/${uploadId}`, { method: "DELETE" });
  },

  async listReaderFonts(): Promise<ReaderFont[]> {
    if (!demoMode) return request<{ items: ReaderFont[] }>("/reader-fonts").then((result) => [...PRESET_READER_FONTS, ...result.items]);
    await pause(80);
    return readerFonts.filter((font) => font.status === "ENABLED");
  },

  async listReaderFontsForAdmin(): Promise<ReaderFont[]> {
    if (!demoMode) return request<{ items: ReaderFont[] }>("/reader-fonts?includeDisabled=true").then((result) => [...PRESET_READER_FONTS, ...result.items]);
    await pause(80);
    return [...readerFonts];
  },

  async createReaderFont(input: { displayName: string; kind: "SERIF" | "SANS"; filename: string; sizeBytes: number; licenseNote?: string }): Promise<ReaderFont> {
    if (!demoMode) return request("/reader-fonts", { method: "POST", body: JSON.stringify(input) });
    await pause(220);
    const extension = input.filename.split(".").at(-1)?.toUpperCase() as ReaderFont["format"];
    const font: ReaderFont = {
      id: randomId(),
      displayName: input.displayName || input.filename,
      familyName: input.displayName || input.filename,
      kind: input.kind,
      source: "CUSTOM",
      status: "ENABLED",
      format: ["WOFF2", "WOFF", "TTF", "OTF"].includes(extension ?? "") ? extension : "WOFF2",
      licenseNote: input.licenseNote,
      createdAt: new Date().toISOString(),
    };
    readerFonts = [...readerFonts, font];
    return font;
  },

  async uploadReaderFontContent(fontId: string, file: File, onProgress: (progress: number) => void): Promise<ReaderFont> {
    if (!demoMode) {
      const token = await ensureCsrfToken();
      const locale = getActiveLocale();
      return uploadBinary<ReaderFont>(`/api/v1/reader-fonts/${fontId}/content`, {
        file, csrfToken: token, onProgress, locale,
        expectedResponse: { id: fontId, statuses: ["ENABLED", "DISABLED"] },
        messages: {
          failed: translate(locale, "errors.uploadFontFailed"),
          interrupted: translate(locale, "errors.uploadFontInterrupted"),
          invalidResponse: translate(locale, "errors.uploadFontInvalidResponse"),
          aborted: translate(locale, "errors.uploadAborted"),
        },
      });
    }
    onProgress(100);
    await pause(80);
    return readerFonts.find((font) => font.id === fontId) ?? PRESET_READER_FONTS[0];
  },

  async setReaderFontStatus(fontId: string, status: "ENABLED" | "DISABLED"): Promise<ReaderFont> {
    if (!demoMode) return request(`/reader-fonts/${fontId}`, { method: "PATCH", body: JSON.stringify({ status }) });
    await pause(120);
    readerFonts = readerFonts.map((font) => font.id === fontId ? { ...font, status } : font);
    return readerFonts.find((font) => font.id === fontId) ?? PRESET_READER_FONTS[0];
  },

  async executeRecycleOperation(entry: RecycleBinEntry, preview: FileOperationPreview): Promise<FileOperation> {
    if (!demoMode) return request(preview.type === "RESTORE" ? `/recycle-bin/${entry.id}/restore` : `/recycle-bin/${entry.id}`, {
      method: preview.type === "RESTORE" ? "POST" : "DELETE",
      headers: { "Idempotency-Key": `preview:${preview.previewToken}` },
      body: JSON.stringify({ previewToken: preview.previewToken, expectedFingerprint: preview.expectedFingerprint }),
    });
    await pause(300);
    recycleBin = recycleBin.filter((candidate) => candidate.id !== entry.id);
    if (preview.type === "RESTORE") {
      books = books.map((book) => book.id === entry.bookId ? { ...book, status: "AVAILABLE" } : book);
    }
    const operation: FileOperation = {
      id: randomId(),
      type: preview.type,
      status: "SUCCEEDED",
      sourcePath: preview.sourcePath,
      targetPath: preview.targetPath,
      createdAt: new Date().toISOString(),
      stage: translate(getActiveLocale(), "errors.demoUploadVerifiedStage"),
    };
    operations = [operation, ...operations];
    return operation;
  },

  async listAnnotations(bookId?: string, query?: string): Promise<Annotation[]> {
    if (!demoMode) {
      const params = new URLSearchParams();
      if (bookId) params.set("bookId", bookId);
      if (query?.trim()) params.set("q", query.trim());
      return request<{ items: Annotation[] }>(`/annotations${params.size ? `?${params}` : ""}`).then(result => result.items);
    }
    await pause(100);
    const locale = getActiveLocale();
    const normalizedQuery = toLocaleLower(query?.trim() ?? "", locale);
    return annotations.filter((annotation) => (!bookId || annotation.bookId === bookId) && (!normalizedQuery || toLocaleLower([annotation.bookTitle, annotation.bookAuthor, annotation.quote, annotation.note].join(" "), locale).includes(normalizedQuery)));
  },

  async listAnnotationBooks(input: { q?: string; cursor?: string; limit?: number } = {}): Promise<AnnotationBookPage> {
    if (!demoMode) {
      const params = new URLSearchParams({ limit: String(input.limit ?? 36) });
      if (input.q) params.set("q", input.q);
      if (input.cursor) params.set("cursor", input.cursor);
      return request(`/annotations/books?${params.toString()}`);
    }
    await pause(100);
    const locale = getActiveLocale();
    const grouped = new Map<string, Annotation[]>();
    annotations.filter((annotation) => annotation.type !== "BOOKMARK").forEach((annotation) => {
      grouped.set(annotation.bookId, [...(grouped.get(annotation.bookId) ?? []), annotation]);
    });
    const query = toLocaleLower(input.q?.trim() ?? "", locale);
    const items = Array.from(grouped.entries()).map(([bookId, items]) => {
      const rawBook = books.find((candidate) => candidate.id === bookId);
      const book = rawBook ? localizeDemoBook(rawBook, locale) : undefined;
      return {
        bookId,
        bookTitle: book?.title ?? items[0].bookTitle ?? translate(locale, "errors.demoUnknownBook"),
        bookAuthor: book?.author ?? items[0].bookAuthor ?? translate(locale, "errors.demoUnknownAuthor"),
        coverUrl: book?.coverUrl ?? "",
        annotationCount: items.length,
        noteCount: items.filter((item) => item.type === "NOTE").length,
        highlightCount: items.filter((item) => item.style === "HIGHLIGHT").length,
        underlineCount: items.filter((item) => item.style === "UNDERLINE").length,
        boldCount: items.filter((item) => item.style === "BOLD").length,
        latestAt: items.map((item) => item.updatedAt ?? item.createdAt).sort().at(-1) ?? new Date().toISOString(),
      };
    }).filter((item) => !query || toLocaleLower(`${item.bookTitle} ${item.bookAuthor}`, locale).includes(query));
    return { items };
  },

  async downloadAnnotationExport(bookId: string, format: "DOCX" | "XLSX"): Promise<string> {
    const locale = getActiveLocale();
    if (demoMode) throw new Error(translate(locale, "errors.demoExportUnsupported"));
    const response = await fetch(`/api/v1/annotations/books/${bookId}/export/${format}`, {
      credentials: "include",
      headers: { "X-Humite-Locale": locale },
    });
    if (!response.ok) {
      const problem = await response.json().catch(() => ({ title: translate(locale, "errors.demoExportFailed") }));
      throw new Error(problem.detail ?? problem.title ?? `HTTP ${response.status}`);
    }
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const quotedName = disposition.match(/filename="([^"]+)"/i)?.[1];
    const filename = encodedName
      ? decodeURIComponent(encodedName)
      : quotedName ?? translate(locale, "errors.demoExportDefaultFilename", { ext: format.toLowerCase() });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    return filename;
  },

  async createAnnotation(input: Omit<Annotation, "id" | "createdAt" | "updatedAt">): Promise<Annotation> {
    if (!demoMode) {
      const { bookTitle, ...payload } = input;
      void bookTitle;
      return trackSessionSave(request<Annotation>("/annotations", { method: "POST", body: JSON.stringify(payload) }));
    }
    await pause(100);
    const now = new Date().toISOString();
    const annotation: Annotation = {
      ...input,
      id: randomId(),
      createdAt: now,
      updatedAt: now,
    };
    annotations = [annotation, ...annotations];
    return annotation;
  },

  async deleteAnnotation(id: string): Promise<void> {
    if (!demoMode) return request(`/annotations/${id}`, { method: "DELETE" });
    await pause(80);
    annotations = annotations.filter((annotation) => annotation.id !== id);
  },

  async getSystemUpdateStatus(signal?: AbortSignal): Promise<SystemUpdateStatusView> {
    if (!demoMode) return request("/system-updates/status", { signal });
    return demoGetSystemUpdateStatus(demoSessionUser());
  },

  async updateSystemUpdateSettings(input: SystemUpdateSettingsInput): Promise<SystemUpdateStatusView> {
    if (!demoMode) return request("/system-updates/settings", { method: "PUT", body: JSON.stringify(input) });
    return demoUpdateSystemUpdateSettings(demoSessionUser(), input);
  },

  async checkSystemUpdates(): Promise<SystemUpdateStatusView> {
    if (!demoMode) return request("/system-updates/check", { method: "POST" });
    return demoCheckSystemUpdates(demoSessionUser());
  },

  async dismissSystemUpdate(tagName: string): Promise<SystemUpdateStatusView> {
    if (!demoMode) return request("/system-updates/dismiss", { method: "POST", body: JSON.stringify({ tagName }) });
    return demoDismissSystemUpdate(demoSessionUser(), tagName);
  },

  async triggerSystemUpgrade(targetTag?: string): Promise<UpgradeJobView> {
    if (!demoMode) {
      return request("/system-updates/upgrade", {
        method: "POST",
        body: JSON.stringify(targetTag ? { targetTag } : {}),
      });
    }
    return demoTriggerSystemUpgrade(demoSessionUser(), targetTag);
  },

  async getCurrentSystemUpgrade(signal?: AbortSignal): Promise<CurrentUpgradeJobResponse> {
    if (!demoMode) return request("/system-updates/upgrade/current", { signal });
    return demoGetCurrentSystemUpgrade(demoSessionUser());
  },
};

export interface ActiveSession { id:string; userId:string; username:string; displayName:string; role:string; createdAt:string; lastAccessAt:string; expiresAt:string; current:boolean; ending:boolean }
