import { AppLoading } from "../components/AppLoading";
import { RequestErrorPage } from "./HttpErrorPage";
import { usePermissions } from "../auth/permissions";
import { BookReviewsPanel } from "../features/reviews/BookReviewsPanel";
import { BookMetadataLayout, bookDetailMetadataFieldsSx, bookMetadataTitleSx } from "../components/BookMetadataLayout";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { api, ApiRequestError } from "../api/client";
import { RequireAuth, useAuth } from "../auth/AuthContext";
import { AddToBooklistDialog } from "../components/AddToBooklistDialog";
import { FileOperationDialog } from "../components/FileOperationDialog";
import { PageBackAction, PageContainer, PageHeader } from "../components/PageHeader";
import type { BookFormat, BookMetadata } from "../domain/types";
import { tokens } from "../theme/tokens";
import { Skeleton } from "../ui/antd";
import { Button } from "../ui/buttons";
import { Alert, Chip, Divider } from "../ui/feedback";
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
    enabled: Boolean(metadata && book?.available && ((!metadata.description && metadata.sources.description !== "MANUAL") || (!metadata.authorBiography && metadata.sources.authorBiography !== "MANUAL"))),
    retry: false,
    staleTime: 300000,
  });
  const title = metadata?.title || book?.title || "";
  const author = metadata?.authors.join(" / ") || book?.author;
  const description = metadata ? metadata.description || (metadata.sources.description === "MANUAL" ? undefined : sourceQuery.data?.description) : book?.description;
  const biography = metadata?.authorBiography || (metadata?.sources.authorBiography === "MANUAL" ? undefined : sourceQuery.data?.authorBiography);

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
      actions={<Button variant="contained" disabled={!book?.available} onClick={() => book && navigate(`/reader/${book.id}`)}>{t("catalog.bookDetail.startReading")}</Button>}
      metadataPending={metadataQuery.isPending}
      metadataError={metadataQuery.isError}
      metadataFetching={metadataQuery.isFetching}
      onRetryMetadata={() => void metadataQuery.refetch()}
      displayedMetadata={metadata ? { ...metadata, publiclyVisible: true } : undefined}
      knowledgeSection={Boolean(metadata?.knowledgeTerms?.length) && (
        <Box component="section" aria-label={t("catalog.bookDetail.knowledgeLabel")}>
          <Typography variant="caption" color="text.muted">{t("catalog.bookDetail.knowledgeLabel")}</Typography>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px` }}>
            {metadata?.knowledgeTerms?.map(term => <Chip key={term} label={term} sx={{ maxWidth: "100%" }} />)}
          </Stack>
        </Box>
      )}
      sourceError={sourceQuery.isError ? sourceQuery.error : null}
      sourceFetching={sourceQuery.isFetching}
      onRetrySource={() => void sourceQuery.refetch()}
      description={description}
      authorBiography={biography}
    />
  );
}

function MemberBookDetailPage() {
  const { t, locale } = useI18n();
  const { bookId = "" } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [fileOperation, setFileOperation] = useState<"RENAME" | "TRASH" | null>(null);
  const feedback = useFeedback();
  const [notice, setNotice] = useState("");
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
  const sourceQuery = useQuery({
    queryKey: ["book-bibliography-source", bookId, locale],
    queryFn: ({ signal }) => api.getBookBibliographySource(bookId, signal),
    enabled: Boolean(metadata && book?.status === "AVAILABLE" && !metadata.authorBiography && metadata.sources.authorBiography !== "MANUAL"),
    retry: false,
    staleTime: 300000,
  });
  const knowledgeQuery = useQuery({
    queryKey: ["book-knowledge-draft", bookId, locale],
    queryFn: ({ signal }) => api.getBookKnowledge(bookId, signal),
    enabled: Boolean(book) && can("knowledge.view"),
    retry: false,
  });
  const description = metadata ? metadata.description : book?.description;
  const authorBiography = metadata?.authorBiography || (metadata?.sources.authorBiography === "MANUAL" ? undefined : sourceQuery.data?.authorBiography);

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
          {!can("library.edit") && can("library.files") && (
            <Button variant="outlined" onClick={() => setFileOperation("RENAME")}>{t("catalog.bookDetail.renameOriginal")}</Button>
          )}
          {can("library.trash") && (
            <Button variant="outlined" color="error" disabled={book.status === "TRASHED"} onClick={() => setFileOperation("TRASH")}>
              {t("catalog.bookDetail.deleteBook")}
            </Button>
          )}
        </>
      )}
      metadataPending={metadataQuery.isPending}
      metadataError={metadataQuery.isError}
      metadataFetching={metadataQuery.isFetching}
      onRetryMetadata={() => void metadataQuery.refetch()}
      displayedMetadata={metadata}
      knowledgeSection={can("knowledge.view") && (
        <Box component="section" aria-label={t("catalog.bookDetail.knowledgeLabel")}>
          <Typography variant="caption" color="text.muted">{t("catalog.bookDetail.knowledgeLabel")}</Typography>
          {knowledgeQuery.isPending ? <Typography role="status" variant="caption">{t("catalog.bookDetail.knowledgeLoading")}</Typography>
            : knowledgeQuery.isError ? <Alert severity="error" action={<Button onClick={() => void knowledgeQuery.refetch()}>{t("catalog.bookDetail.retryKnowledge")}</Button>}>{t("catalog.bookDetail.knowledgeLoadError")}</Alert>
            : (metadata?.knowledgeTerms?.length || knowledgeQuery.data?.points.length) ? (
              <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px` }}>
                {[...new Map([...(metadata?.knowledgeTerms ?? []), ...(knowledgeQuery.data?.points ?? []).map(point => point.name)].map(name => [toLocaleLower(name.normalize("NFKC").trim(), locale), name])).values()].map(name => <Chip key={name} label={name} />)}
              </Stack>
            ) : <Typography color="text.muted">—</Typography>}
        </Box>
      )}
      sourceError={sourceQuery.isError ? sourceQuery.error : null}
      sourceFetching={sourceQuery.isFetching}
      onRetrySource={() => void sourceQuery.refetch()}
      description={description}
      authorBiography={authorBiography}
      afterLayout={book && (
        <>
          <BookReviewsPanel key={`${book.id}:${user?.id}`} bookId={book.id} bookTitle={book.title} />
          <AddToBooklistDialog open={adding} bookId={book.id} bookTitle={book.title} onClose={() => setAdding(false)} onCompleted={message => { setAdding(false); setNotice(message); }} />
          {(can("library.files") || can("library.trash")) && (
            <FileOperationDialog
              book={fileOperation ? book : null}
              type={fileOperation}
              onClose={() => setFileOperation(null)}
              onCompleted={result => {
                void queryClient.invalidateQueries({ queryKey: ["book", bookId] });
                void queryClient.invalidateQueries({ queryKey: ["books"] });
                void queryClient.invalidateQueries({ queryKey: ["recycle-bin"] });
                void queryClient.invalidateQueries({ queryKey: ["display-books"] });
                void queryClient.invalidateQueries({ queryKey: ["file-task-history"] });
                if (result.type === "TRASH" && ["SUCCEEDED", "PLANNED", "RUNNING"].includes(result.status)) {
                  const message = result.status === "SUCCEEDED" ? t("catalog.bookDetail.trashedImmediate") : t("catalog.bookDetail.trashedSubmitted");
                  feedback?.[result.status === "SUCCEEDED" ? "success" : "info"]({ title: message });
                  navigate(returnTo, { replace: true });
                } else if (result.type === "RENAME") {
                  setNotice(t("metadata.edit.feedback.renamed"));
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
  metadataPending: boolean;
  metadataError: boolean;
  metadataFetching: boolean;
  onRetryMetadata: () => void;
  displayedMetadata?: BookMetadata;
  knowledgeSection?: ReactNode;
  sourceError: Error | null;
  sourceFetching: boolean;
  onRetrySource: () => void;
  description?: string;
  authorBiography?: string;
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
  metadataPending,
  metadataError,
  metadataFetching,
  onRetryMetadata,
  displayedMetadata,
  knowledgeSection,
  sourceError,
  sourceFetching,
  onRetrySource,
  description,
  authorBiography,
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
            {sourceError && <BibliographySourceError error={sourceError} retrying={sourceFetching} onRetry={onRetrySource} />}
            <Box component="section" aria-labelledby="book-description-title">
              <Typography id="book-description-title" variant="h5" component="h3" sx={{ mb: `${tokens.spacing[3]}px` }}>{t("catalog.bookDetail.descriptionTitle")}</Typography>
              <Typography color={description ? "text.primary" : "text.muted"} sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{description || "—"}</Typography>
            </Box>
            <Box component="section" aria-label={t("catalog.bookDetail.authorBioTitle")}>
              <Typography variant="h5" component="h3" sx={{ mb: `${tokens.spacing[3]}px` }}>{t("catalog.bookDetail.authorBioTitle")}</Typography>
              <Typography color={authorBiography ? "text.primary" : "text.muted"} sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{authorBiography || "—"}</Typography>
            </Box>
          </BookMetadataLayout>
          {afterLayout}
        </>
      )}
      {footer}
    </PageContainer>
  );
}

function BibliographySourceError({ error, retrying, onRetry }: { error: Error; retrying: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  if (error instanceof ApiRequestError && error.code === "BIBLIOGRAPHY_PDF_ENCRYPTED") {
    return null;
  }
  return <Alert severity="warning" action={<Button disabled={retrying} onClick={onRetry}>{t("catalog.bookDetail.retrySource")}</Button>}>
    {error.message || t("catalog.bookDetail.sourceLoadError")}
  </Alert>;
}

function MetadataFields({ metadata }: { metadata: BookMetadata }) {
  const { t, locale } = useI18n();
  const subjects = metadata.subjectCodes ?? [];
  return <DetailFields fields={[
    [t("catalog.bookDetail.fields.translators"), metadata.translators.join(" / ")],
    [t("catalog.bookDetail.fields.publisher"), metadata.publisher],
    [t("catalog.bookDetail.fields.publishedDate"), formatPublicationDate(metadata.publishedDate, locale)], [t("catalog.bookDetail.fields.isbn"), metadata.isbn],
    [t("catalog.bookDetail.fields.language"), formatLanguages(metadata.language, locale)], [t("catalog.bookDetail.fields.series"), metadata.series], [t("catalog.bookDetail.fields.seriesIndex"), metadata.seriesIndex?.toString()],
    [t("catalog.bookDetail.fields.publiclyVisible"), metadata.publiclyVisible === undefined ? undefined : metadata.publiclyVisible ? t("catalog.bookDetail.fields.publicVisibleYes") : t("catalog.bookDetail.fields.publicVisibleNo")],
    [t("catalog.bookDetail.fields.tags"), metadata.tags.join(t("catalog.listSeparator"))], [t("catalog.bookDetail.fields.subjects"), subjects.length ? <Stack spacing={1} sx={(theme: UiTheme) => ({ "& a": { color: theme.palette.mode === "dark" ? theme.palette.primary.main : theme.palette.primary.dark } })}>{subjects.map(code => <Link key={code} to={`/library?advanced=1&subject=${encodeURIComponent(code)}`}>{themaPath(code, locale)}</Link>)}</Stack> : undefined],
  ]} />;
}

function DetailFields({ fields }: { fields: [string, ReactNode][] }) {
  return <Box component="dl" sx={{ ...bookDetailMetadataFieldsSx, m: 0 }}>
    {fields.map(([label, value]) => <Box
      key={label}
      sx={{
        display: "grid",
        gridTemplateColumns: { xs: "84px minmax(0, 1fr)", sm: "76px minmax(0, 1fr)" },
        columnGap: 1.5,
        alignItems: "baseline",
        minWidth: 0,
      }}
    >
      <Typography component="dt" variant="caption" color="text.muted" sx={{ lineHeight: 1.5 }}>{label}</Typography>
      <Typography component="dd" color={value ? "text.primary" : "text.muted"} sx={{ m: 0, lineHeight: 1.5, overflowWrap: "anywhere" }}>{value || "—"}</Typography>
    </Box>)}
  </Box>;
}
