import { AppLoading } from "../components/AppLoading";
import { RequestErrorPage } from "./HttpErrorPage";
import { usePermissions } from "../auth/permissions";
import { BookReviewsPanel } from "../features/reviews/BookReviewsPanel";
import { BookMetadataLayout, bookDetailMetadataFieldsSx, bookMetadataTitleSx } from "../components/BookMetadataLayout";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, ApiRequestError } from "../api/client";
import { RequireAuth, useAuth } from "../auth/AuthContext";
import { AddToBooklistDialog } from "../components/AddToBooklistDialog";
import { FileOperationDialog } from "../components/FileOperationDialog";
import { PageBackAction, PageContainer, PageHeader } from "../components/PageHeader";
import type { Book, BookFormat, BookMetadata } from "../domain/types";
import { tokens } from "../theme/tokens";
import { Skeleton } from "../ui/antd";
import { Button } from "../ui/buttons";
import { Alert, Chip, Divider } from "../ui/feedback";
import { Checkbox, Rate } from "../ui/forms";
import { Box, Snackbar, Stack, Typography, type UiTheme } from "../ui/primitives";
import { useFeedback } from "../ui/notifications";
import { themaPath } from "../domain/thema";
import { formatLanguages } from "../domain/languages";
import { formatPublicationDate } from "../domain/publication-date";
import { useI18n } from "../i18n/I18nContext";
import { toLocaleLower } from "../i18n/format";

function resolveBookReturnTo(state: unknown, fallback: string): string {
  if (!state || typeof state !== "object" || !("bookReturnTo" in state)) return fallback;
  const candidate = (state as { bookReturnTo?: unknown }).bookReturnTo;
  return typeof candidate === "string" && /^\/library(?:\/all)?(?:[?#]|$)/.test(candidate) ? candidate : fallback;
}

// 公开与成员书籍详情共用同一详情主体视图；编辑统一跳转到独立元信息编辑路由。
// Public and member book details share one detail body; metadata editing routes to the dedicated edit page.
export function BookDetailPage() {
  const { t } = useI18n();
  const { user, ready } = useAuth();
  if (!ready) return <AppLoading label={t("catalog.bookDetail.checkingAuth")} />;
  return user ? <RequireAuth><MemberBookDetailPage /></RequireAuth> : <PublicBookDetailPage />;
}

function PublicBookDetailPage() {
  const { t, locale } = useI18n();
  const { can } = usePermissions();
  const { bookId = "" } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const returnTo = resolveBookReturnTo(location.state, "/library");
  const query = useQuery({
    queryKey: ["display-book", bookId, locale],
    queryFn: () => api.getDisplayBook(bookId),
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[1] === bookId ? previousData : undefined),
  });
  const book = query.data;
  const metadataQuery = useQuery({
    queryKey: ["display-book-metadata", bookId, locale],
    queryFn: () => api.getDisplayBookMetadata(bookId),
    enabled: Boolean(book),
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[1] === bookId ? previousData : undefined),
  });
  const metadata = metadataQuery.data;
  const sourceQuery = useQuery({
    queryKey: ["display-book-bibliography-source", bookId, locale],
    queryFn: ({ signal }) => api.getDisplayBookBibliographySource(bookId, signal),
    enabled: Boolean(metadata && book?.available && !metadata.description && metadata.sources.description !== "MANUAL"),
    retry: false,
    staleTime: 300000,
  });
  const title = metadata?.title || book?.title || "";
  const author = metadata?.authors.join(" / ") || book?.author;
  const description = metadata ? metadata.description || (metadata.sources.description === "MANUAL" ? undefined : sourceQuery.data?.description) : book?.description;

  return (
    <BookDetailBody
      onBack={() => navigate(returnTo)}
      bookPending={query.isPending}
      bookError={query.isError && !book ? query.error : null}
      bookFetching={query.isFetching}
      onRetryBook={() => void query.refetch()}
      hasBook={Boolean(book)}
      coverUrl={metadata?.coverUrl || book?.coverUrl}
      format={book?.format}
      title={title}
      subtitle={metadata?.subtitle}
      author={author}
      available={Boolean(book?.available)}
      actions={book && (
        <>
          <Button variant="contained" disabled={!can("reader.read") || !book.available} onClick={() => navigate(`/reader/${book.id}`)}>
            {t("catalog.bookDetail.startReading")}
          </Button>
          {can("library.download") && book.available && book.format && (
            <Button component="a" variant="outlined" href={`/api/v1/display-books/${encodeURIComponent(book.id)}/download`} download={`${title}.${book.format.toLowerCase()}`}>
              {t("catalog.bookDetail.downloadOriginal")}
            </Button>
          )}
        </>
      )}
      metadataPending={metadataQuery.isPending}
      metadataError={metadataQuery.isError}
      metadataFetching={metadataQuery.isFetching}
      onRetryMetadata={() => void metadataQuery.refetch()}
      displayedMetadata={metadata}
      knowledgeSection={(
        <KnowledgeSection>
          {metadataQuery.isLoading ? (
            <Typography role="status" color="text.secondary">{t("catalog.bookDetail.knowledgeLoading")}</Typography>
          ) : metadata?.knowledgeTerms?.length ? (
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px` }}>
              {metadata.knowledgeTerms.map((term) => <Chip key={term} label={term} sx={{ maxWidth: "100%" }} />)}
            </Stack>
          ) : (
            <Typography color="text.muted">—</Typography>
          )}
        </KnowledgeSection>
      )}
      sourceError={sourceQuery.isError ? sourceQuery.error : null}
      sourceFetching={sourceQuery.isFetching}
      onRetrySource={() => void sourceQuery.refetch()}
      description={description}
    />
  );
}

type StatusToggleField = "isRead" | "archived" | "publiclyVisible";

function MemberBookDetailPage() {
  const { t, locale } = useI18n();
  const { bookId = "" } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [fileOperation, setFileOperation] = useState<"TRASH" | null>(null);
  const feedback = useFeedback();
  const [notice, setNotice] = useState("");
  const [statusError, setStatusError] = useState("");
  const [autoGeneratingKnowledge, setAutoGeneratingKnowledge] = useState(false);
  const statusSeqRef = useRef<Record<StatusToggleField, number>>({ isRead: 0, archived: 0, publiclyVisible: 0 });
  const statusInFlightRef = useRef(0);
  const pendingStatusInvalidateRef = useRef(false);
  const autoKnowledgeAttempted = useRef(new Set<string>());
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const query = useQuery({
    queryKey: ["book", bookId, user?.id, locale],
    queryFn: () => api.getBook(bookId),
    placeholderData: (previousData, previousQuery) =>
      previousQuery?.queryKey[1] === bookId && previousQuery?.queryKey[2] === user?.id ? previousData : undefined,
  });
  const metadataQuery = useQuery({
    queryKey: ["book-metadata", bookId, locale],
    queryFn: () => api.getBookMetadata(bookId),
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[1] === bookId ? previousData : undefined),
  });
  const returnTo = resolveBookReturnTo(location.state, "/library/all");
  const { can } = usePermissions();
  const book = query.data;
  const metadata = metadataQuery.data;
  const title = metadata?.title || book?.title || "";
  const author = metadata?.authors.join(" / ") || book?.author;
  const canReadKnowledge = Boolean(book) && book?.status === "AVAILABLE" && can("knowledge.view") && can("reader.read");
  const knowledgeQuery = useQuery({
    queryKey: ["book-knowledge-draft", bookId, locale],
    queryFn: ({ signal }) => api.getBookKnowledge(bookId, signal),
    enabled: canReadKnowledge,
    retry: false,
  });
  const description = metadata ? metadata.description : book?.description;

  const canGenerateKnowledge = can("knowledge.generate");
  const hasCombinedKnowledge = Boolean(metadata?.knowledgeTerms?.length || knowledgeQuery.data?.points?.length);
  const knowledgeReadyForAuto = canReadKnowledge
    && canGenerateKnowledge
    && knowledgeQuery.isSuccess
    && metadataQuery.isSuccess
    && !hasCombinedKnowledge;

  useEffect(() => {
    if (!book || !knowledgeReadyForAuto) return;
    const attemptKey = `${book.id}:${book.fingerprint}`;
    if (autoKnowledgeAttempted.current.has(attemptKey)) return;
    autoKnowledgeAttempted.current.add(attemptKey);
    setAutoGeneratingKnowledge(true);
    void (async () => {
      try {
        const availability = await api.getAiServiceAvailability();
        if (!availability.enabled || !availability.hasEnabledProvider) return;
        await api.generateBookKnowledge(book.id);
        if (!mountedRef.current) return;
        void queryClient.invalidateQueries({ queryKey: ["book-knowledge-draft", book.id] });
        void queryClient.invalidateQueries({ queryKey: ["book-metadata", book.id] });
        void queryClient.invalidateQueries({ queryKey: ["book-knowledge"] });
      } catch {
        // Silent fallback when AI is unavailable, returns 409 KNOWLEDGE_BUSY, or lacks extractable text.
      } finally {
        if (mountedRef.current) setAutoGeneratingKnowledge(false);
      }
    })();
  }, [book, knowledgeReadyForAuto, queryClient]);

  const patchStatusFieldInCaches = (field: StatusToggleField, value: boolean) => {
    if (field === "isRead" || field === "archived") {
      queryClient.setQueriesData<Book>({ queryKey: ["book", bookId] }, (current) => (current ? { ...current, [field]: value } : current));
    }
    queryClient.setQueriesData<BookMetadata>({ queryKey: ["book-metadata", bookId] }, (current) => (current ? { ...current, [field]: value } : current));
  };

  const toggleStatus = async (field: StatusToggleField, next: boolean) => {
    if (!book) return;
    const seq = ++statusSeqRef.current[field];
    statusInFlightRef.current += 1;
    setStatusError("");
    patchStatusFieldInCaches(field, next);
    try {
      const updated = await api.updateBookStatus(book.id, { [field]: next });
      pendingStatusInvalidateRef.current = true;
      if (statusSeqRef.current[field] === seq) {
        patchStatusFieldInCaches(field, updated[field]);
      }
    } catch (reason) {
      if (statusSeqRef.current[field] === seq) {
        patchStatusFieldInCaches(field, !next);
        const message = reason instanceof Error && reason.message ? reason.message : t("catalog.bookDetail.statusToggles.updateFailed");
        setStatusError(message);
        feedback?.error({ title: message });
      }
    } finally {
      statusInFlightRef.current -= 1;
      if (statusInFlightRef.current === 0 && pendingStatusInvalidateRef.current) {
        pendingStatusInvalidateRef.current = false;
        void queryClient.invalidateQueries({ queryKey: ["book", bookId] });
        void queryClient.invalidateQueries({ queryKey: ["book-metadata", bookId] });
        void queryClient.invalidateQueries({ queryKey: ["books"] });
        void queryClient.invalidateQueries({ queryKey: ["display-books"] });
      }
    }
  };

  const isRead = metadata?.isRead ?? book?.isRead ?? false;
  const archived = metadata?.archived ?? book?.archived ?? false;
  const publiclyVisible = metadata?.publiclyVisible ?? false;

  return (
    <BookDetailBody
      onBack={() => navigate(returnTo)}
      bookPending={query.isPending}
      bookError={query.isError && !query.data ? query.error : null}
      bookFetching={query.isFetching}
      onRetryBook={() => void query.refetch()}
      hasBook={Boolean(!query.isError && book)}
      coverUrl={metadata?.coverUrl || book?.coverUrl}
      format={book?.format}
      title={title}
      subtitle={metadata?.subtitle}
      author={author}
      available={book?.status === "AVAILABLE"}
      actions={book && (
        <>
          <Button variant="contained" disabled={!can("reader.read") || book.status !== "AVAILABLE"} onClick={() => navigate(`/reader/${book.id}`)}>
            {book.progress > 0 ? t("catalog.bookDetail.continueReading") : t("catalog.bookDetail.startReading")}
          </Button>
          {can("library.download") && book.status === "AVAILABLE" && (
            <Button component="a" variant="outlined" href={`/api/v1/books/${encodeURIComponent(book.id)}/download`} download={`${title}.${book.format.toLowerCase()}`}>
              {t("catalog.bookDetail.downloadOriginal")}
            </Button>
          )}
          <Button variant="outlined" disabled={!can("booklists.edit") || book.status !== "AVAILABLE"} onClick={() => setAdding(true)}>
            {t("catalog.bookDetail.addToBooklist")}
          </Button>
          {can("library.edit") && (
            <Button
              variant="outlined"
              onClick={() => navigate(`/library/books/${encodeURIComponent(book.id)}/edit`, {
                state: { bookDetailReturnTo: `/library/books/${book.id}`, bookReturnTo: returnTo },
              })}
            >
              {t("catalog.bookDetail.editMetadata")}
            </Button>
          )}
          {can("library.trash") && (
            <Button variant="outlined" color="error" disabled={book.status === "TRASHED"} onClick={() => setFileOperation("TRASH")}>
              {t("catalog.bookDetail.deleteBook")}
            </Button>
          )}
        </>
      )}
      statusToggles={book && (
        <Stack spacing={1}>
          <Box
            role="group"
            aria-label={t("catalog.bookDetail.statusToggles.groupLabel")}
            sx={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: `${tokens.spacing[4]}px` }}
          >
            <Checkbox
              checked={isRead}
              onChange={(event: { target: { checked: boolean } }) => void toggleStatus("isRead", event.target.checked)}
            >
              {t("catalog.bookDetail.statusToggles.read")}
            </Checkbox>
            <Checkbox
              checked={archived}
              onChange={(event: { target: { checked: boolean } }) => void toggleStatus("archived", event.target.checked)}
            >
              {t("catalog.bookDetail.statusToggles.archived")}
            </Checkbox>
            <Checkbox
              checked={publiclyVisible}
              disabled={!can("library.edit") || metadataQuery.isPending || metadataQuery.isError || !metadata}
              onChange={(event: { target: { checked: boolean } }) => void toggleStatus("publiclyVisible", event.target.checked)}
            >
              {t("catalog.bookDetail.statusToggles.publiclyVisible")}
            </Checkbox>
          </Box>
          {statusError && (
            <Alert severity="error" onClose={() => setStatusError("")}>
              {statusError}
            </Alert>
          )}
        </Stack>
      )}
      metadataPending={metadataQuery.isPending}
      metadataError={metadataQuery.isError}
      metadataFetching={metadataQuery.isFetching}
      onRetryMetadata={() => void metadataQuery.refetch()}
      displayedMetadata={metadata}
      knowledgeSection={can("knowledge.view") && (
        <KnowledgeSection>
          {knowledgeQuery.isLoading ? (
            <Typography role="status" color="text.secondary">{t("catalog.bookDetail.knowledgeLoading")}</Typography>
          ) : knowledgeQuery.isError ? (
            <Alert severity="error" action={<Button onClick={() => void knowledgeQuery.refetch()}>{t("catalog.bookDetail.retryKnowledge")}</Button>}>
              {t("catalog.bookDetail.knowledgeLoadError")}
            </Alert>
          ) : (metadata?.knowledgeTerms?.length || knowledgeQuery.data?.points.length) ? (
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px` }}>
              {[...new Map([...(metadata?.knowledgeTerms ?? []), ...(knowledgeQuery.data?.points ?? []).map((point) => point.name)].map((name) => [toLocaleLower(name.normalize("NFKC").trim(), locale), name])).values()].map((name) => <Chip key={name} label={name} />)}
            </Stack>
          ) : autoGeneratingKnowledge ? (
            <Typography role="status" color="text.secondary">{t("catalog.bookDetail.knowledgeAutoProcessing")}</Typography>
          ) : (
            <Typography color="text.muted">—</Typography>
          )}
        </KnowledgeSection>
      )}
      description={description}
      reviewsSection={book && <BookReviewsPanel key={`${book.id}:${user?.id}`} bookId={book.id} bookTitle={book.title} />}
      afterLayout={book && (
        <>
          <AddToBooklistDialog open={adding} bookId={book.id} bookTitle={book.title} onClose={() => setAdding(false)} onCompleted={(message) => { setAdding(false); setNotice(message); }} />
          {can("library.trash") && (
            <FileOperationDialog
              book={fileOperation ? book : null}
              type={fileOperation}
              onClose={() => setFileOperation(null)}
              onCompleted={(result) => {
                void queryClient.invalidateQueries({ queryKey: ["book", bookId] });
                void queryClient.invalidateQueries({ queryKey: ["books"] });
                void queryClient.invalidateQueries({ queryKey: ["recycle-bin"] });
                void queryClient.invalidateQueries({ queryKey: ["display-books"] });
                void queryClient.invalidateQueries({ queryKey: ["file-task-history"] });
                if (result.type === "TRASH" && ["SUCCEEDED", "PLANNED", "RUNNING"].includes(result.status)) {
                  const message = result.status === "SUCCEEDED" ? t("catalog.bookDetail.trashedImmediate") : t("catalog.bookDetail.trashedSubmitted");
                  feedback?.[result.status === "SUCCEEDED" ? "success" : "info"]({ title: message });
                  navigate(returnTo, { replace: true });
                } else {
                  setNotice(result.status === "SUCCEEDED" ? t("catalog.bookDetail.fileTaskDone") : t("catalog.bookDetail.fileTaskSubmitted"));
                }
              }}
            />
          )}
        </>
      )}
      footer={<Snackbar open={Boolean(notice)} message={notice} autoHideDuration={4500} onClose={() => setNotice("")} />}
    />
  );
}

interface BookDetailBodyProps {
  onBack: () => void;
  bookPending: boolean;
  bookError: Error | null;
  bookFetching: boolean;
  onRetryBook: () => void;
  hasBook: boolean;
  coverUrl?: string;
  format?: BookFormat;
  title: string;
  subtitle?: string;
  author?: string;
  available: boolean;
  actions: ReactNode;
  statusToggles?: ReactNode;
  metadataPending: boolean;
  metadataError: boolean;
  metadataFetching: boolean;
  onRetryMetadata: () => void;
  displayedMetadata?: BookMetadata;
  knowledgeSection?: ReactNode;
  sourceError?: Error | null;
  sourceFetching?: boolean;
  onRetrySource?: () => void;
  description?: string;
  reviewsSection?: ReactNode;
  afterLayout?: ReactNode;
  footer?: ReactNode;
}

function BookDetailBody({
  onBack,
  bookPending,
  bookError,
  bookFetching,
  onRetryBook,
  hasBook,
  coverUrl,
  format,
  title,
  subtitle,
  author,
  available,
  actions,
  statusToggles,
  metadataPending,
  metadataError,
  metadataFetching,
  onRetryMetadata,
  displayedMetadata,
  knowledgeSection,
  sourceError,
  sourceFetching = false,
  onRetrySource,
  description,
  reviewsSection,
  afterLayout,
  footer,
}: BookDetailBodyProps) {
  const { t } = useI18n();
  if (bookError) {
    return <RequestErrorPage error={bookError} retrying={bookFetching} onRetry={onRetryBook} back={<PageBackAction onClick={onBack}>{t("catalog.bookDetail.backToLibrary")}</PageBackAction>} />;
  }
  return (
    <PageContainer>
      <PageHeader back={<PageBackAction inline onClick={onBack}>{t("catalog.bookDetail.backToLibrary")}</PageBackAction>} title={t("catalog.bookDetail.title")} />
      {bookPending ? (
        <div role="status" aria-label={t("catalog.bookDetail.loadingAriaLabel")}><Skeleton active paragraph={{ rows: 8 }} /></div>
      ) : !hasBook ? (
        <Stack spacing={2}>
          <Alert severity="error">{t("catalog.bookDetail.loadError")}</Alert>
          <Button variant="outlined" onClick={onRetryBook}>{t("common.retry")}</Button>
        </Stack>
      ) : (
        <>
          <BookMetadataLayout coverUrl={coverUrl} coverAlt={t("catalog.bookDetail.coverAlt", { title })}>
            {format && (
              <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px`, justifyContent: { xs: "center", sm: "flex-start" } }}>
                <Chip label={format} variant="outlined" size="small" sx={{ maxWidth: "100%" }} />
              </Stack>
            )}
            <Box sx={{ minWidth: 0, textAlign: { xs: "center", sm: "left" } }}>
              <Typography variant="h2" component="h2" sx={bookMetadataTitleSx}>{title}</Typography>
              {subtitle && <Typography sx={{ mt: `${tokens.spacing[2]}px`, overflowWrap: "anywhere" }}>{subtitle}</Typography>}
              <Typography color="text.secondary" sx={{ mt: `${tokens.spacing[2]}px`, overflowWrap: "anywhere" }}>{author}</Typography>
            </Box>
            <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[3]}px`, justifyContent: { xs: "center", sm: "flex-start" } }}>
              {actions}
            </Stack>
            {!available && <Alert severity="warning">{t("catalog.bookDetail.unavailableWarning")}</Alert>}
            <Divider />
            {statusToggles}
            <Box component="section" aria-labelledby="book-bibliography-title">
              <Typography id="book-bibliography-title" variant="h5" component="h3" sx={{ mb: `${tokens.spacing[4]}px` }}>{t("catalog.bookDetail.bibliographyTitle")}</Typography>
              {metadataPending ? (
                <div role="status" aria-label={t("catalog.bookDetail.loadingMetadataAriaLabel")}><Skeleton active paragraph={{ rows: 5 }} /></div>
              ) : metadataError || !displayedMetadata ? (
                <Stack role="alert" spacing={2} sx={{ alignItems: "flex-start" }}>
                  <Typography color="error.main">{t("catalog.bookDetail.metadataLoadError")}</Typography>
                  <Button variant="outlined" disabled={metadataFetching} onClick={onRetryMetadata}>{t("catalog.bookDetail.retryMetadata")}</Button>
                </Stack>
              ) : (
                <MetadataFields metadata={displayedMetadata} />
              )}
            </Box>
            {knowledgeSection}
            {sourceError && onRetrySource && <BibliographySourceError error={sourceError} retrying={sourceFetching} onRetry={onRetrySource} />}
            <Box component="section" aria-labelledby="book-description-title">
              <Typography id="book-description-title" variant="h5" component="h3" sx={{ mb: `${tokens.spacing[3]}px` }}>{t("catalog.bookDetail.descriptionTitle")}</Typography>
              <Typography color={description?.trim() ? "text.primary" : "text.muted"} sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {description?.trim() ? description : "—"}
              </Typography>
            </Box>
            {reviewsSection}
          </BookMetadataLayout>
          {afterLayout}
        </>
      )}
      {footer}
    </PageContainer>
  );
}

function KnowledgeSection({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const headingId = useId();
  return (
    <Box component="section" aria-labelledby={headingId}>
      <Stack spacing={1.5} sx={{ minWidth: 0 }}>
        <Typography id={headingId} variant="h5" component="h3">{t("catalog.bookDetail.knowledgeLabel")}</Typography>
        {children}
      </Stack>
    </Box>
  );
}

function BibliographySourceError({ error, retrying, onRetry }: { error: Error; retrying: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  if (error instanceof ApiRequestError && error.code === "BIBLIOGRAPHY_PDF_ENCRYPTED") {
    return null;
  }
  return (
    <Alert severity="warning" action={<Button disabled={retrying} onClick={onRetry}>{t("catalog.bookDetail.retrySource")}</Button>}>
      {error.message || t("catalog.bookDetail.sourceLoadError")}
    </Alert>
  );
}

function MetadataFields({ metadata }: { metadata: BookMetadata }) {
  const { t, locale } = useI18n();
  const subjects = metadata.subjectCodes ?? [];
  const identifiers = metadata.identifiers?.length
    ? metadata.identifiers
    : metadata.isbn?.trim()
      ? [{ type: "ISBN", value: metadata.isbn.trim() }]
      : [];
  const ratingValue = typeof metadata.rating === "number" && metadata.rating >= 1 && metadata.rating <= 5
    ? Math.round(metadata.rating)
    : undefined;

  return (
    <DetailFields
      fields={[
        [t("catalog.bookDetail.fields.translators"), metadata.translators.join(" / ")],
        [t("catalog.bookDetail.fields.publisher"), metadata.publisher],
        [t("catalog.bookDetail.fields.publishedDate"), formatPublicationDate(metadata.publishedDate, locale)],
        [
          t("catalog.bookDetail.fields.identifiers"),
          identifiers.length ? (
            <Stack spacing={0.5}>
              {identifiers.map((entry, index) => (
                <span key={`${entry.type}-${entry.value}-${index}`}>
                  {entry.type ? `${entry.type}: ${entry.value}` : entry.value}
                </span>
              ))}
            </Stack>
          ) : undefined,
        ],
        [t("catalog.bookDetail.fields.language"), formatLanguages(metadata.language, locale)],
        [t("catalog.bookDetail.fields.series"), metadata.series],
        [t("catalog.bookDetail.fields.seriesIndex"), metadata.seriesIndex?.toString()],
        [
          t("catalog.bookDetail.fields.rating"),
          ratingValue !== undefined ? (
            <Rate disabled count={5} value={ratingValue} aria-label={t("catalog.bookDetail.fields.rating")} />
          ) : undefined,
        ],
        [t("catalog.bookDetail.fields.tags"), metadata.tags.join(t("catalog.listSeparator"))],
        [
          t("catalog.bookDetail.fields.subjects"),
          subjects.length ? (
            <Stack spacing={1} sx={(theme: UiTheme) => ({ "& a": { color: theme.palette.mode === "dark" ? theme.palette.primary.main : theme.palette.primary.dark } })}>
              {subjects.map((code) => <Link key={code} to={`/library?advanced=1&subject=${encodeURIComponent(code)}`}>{themaPath(code, locale)}</Link>)}
            </Stack>
          ) : undefined,
        ],
      ]}
    />
  );
}

function DetailFields({ fields }: { fields: [string, ReactNode][] }) {
  return (
    <Box component="dl" sx={{ ...bookDetailMetadataFieldsSx, m: 0 }}>
      {fields.map(([label, value]) => (
        <Stack
          key={label}
          sx={{
            gap: `${tokens.spacing[1]}px`,
            minWidth: 0,
          }}
        >
          <Typography component="dt" variant="caption" color="text.muted" sx={{ lineHeight: 1.5 }}>{label}</Typography>
          <Typography component="dd" color={value ? "text.primary" : "text.muted"} sx={{ m: 0, lineHeight: 1.5, overflowWrap: "anywhere" }}>{value || "—"}</Typography>
        </Stack>
      ))}
    </Box>
  );
}
