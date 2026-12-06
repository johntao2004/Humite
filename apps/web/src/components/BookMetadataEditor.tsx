import { usePermissions } from "../auth/permissions";
// 书目编辑与封面消费共用缓存更新；普通乐观保存失败须恢复快照，文件冲突时回滚缓存并弹窗确认。
// Metadata/cover consumers share cache updates; failed optimistic saves restore snapshots and file conflicts prompt before proceeding.
import { Alert, Chip, CircularProgress } from "@/ui/feedback";
import { MetadataEditorForm, type MetadataEditorValues } from "./MetadataEditorForm";
import { Button } from "@/ui/buttons";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@/ui/overlays";
import { Box, Stack, Typography } from "@/ui/primitives";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { api, ApiRequestError } from "../api/client";
import type { Book, BookIdentifier, BookKnowledgeDraft, BookMetadata, FileConflict } from "../domain/types";
import { hasIncompleteIdentifier, normalizeIdentifiers } from "./BookIdentifiersField";
import { ThemaSubjectField } from "./ThemaSubjectField";
import type { ContentMetadataSource } from "./BookContentSuggestionButton";
import { useCoverCrop } from "./CoverCropDialog";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

interface EditableMetadata {
  title: string;
  subtitle: string;
  authors: string;
  translators: string;
  language: string;
  publisher: string;
  publishedDate: string;
  identifiers: BookIdentifier[];
  rating: number;
  description: string;
  series: string;
  seriesIndex: string;
  tags: string;
  subjectCodes: string[];
}

const empty: EditableMetadata = {
  title: "",
  subtitle: "",
  authors: "",
  translators: "",
  language: "",
  publisher: "",
  publishedDate: "",
  identifiers: [],
  rating: 0,
  description: "",
  series: "",
  seriesIndex: "",
  tags: "",
  subjectCodes: [],
};

function initialIdentifiers(metadata: BookMetadata): BookIdentifier[] {
  if (metadata.identifiers?.length) {
    return metadata.identifiers.map((entry) => ({ type: entry.type, value: entry.value }));
  }
  const isbn = metadata.isbn?.trim();
  return isbn ? [{ type: "ISBN", value: isbn }] : [];
}

function normalizedRatingValue(rating?: number | null): number | undefined {
  if (typeof rating !== "number" || !Number.isFinite(rating) || rating < 1 || rating > 5) return undefined;
  return Math.round(rating);
}

function visibleBookFromMetadata(book: Book, metadata: BookMetadata): Book {
  return {
    ...book,
    title: metadata.title,
    author: metadata.authors.join(" / "),
    series: metadata.series,
    description: metadata.description ?? "",
    tags: metadata.tags,
    subjectCodes: metadata.subjectCodes ?? [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function updateBookSummaries(value: unknown, updatedBook: Book): unknown {
  if (Array.isArray(value)) return value.map((item) => updateBookSummaries(item, updatedBook));
  if (!isRecord(value)) return value;
  if (value.bookId === updatedBook.id && ("bookTitle" in value || "bookAuthor" in value)) {
    return { ...value, bookTitle: updatedBook.title, bookAuthor: updatedBook.author, coverUrl: updatedBook.coverUrl };
  }
  if (value.kind === "BOOK" && value.sourceId === updatedBook.id) {
    return { ...value, sourceTitle: updatedBook.title };
  }
  if (value.id === updatedBook.id) {
    if ("libraryRoot" in value && "relativePath" in value) return updatedBook;
    return {
      ...value,
      title: updatedBook.title,
      author: updatedBook.author,
      description: updatedBook.description,
      format: updatedBook.format,
      coverUrl: updatedBook.coverUrl,
      available: updatedBook.status === "AVAILABLE",
    };
  }

  const next = { ...value };
  for (const key of ["items", "pages", "previewBooks", "featuredBook", "recentReading", "book"] as const) {
    if (key in next) next[key] = updateBookSummaries(next[key], updatedBook);
  }
  return next;
}

function updateCachedBook(queryClient: QueryClient, updatedBook: Book) {
  const refreshableKeys = new Set([
    "books", "book", "display-books", "booklists", "booklist", "booklist-books",
    "categories", "category", "category-books", "global-search-books", "global-search-notes",
    "annotation-books", "annotations", "notes-feed-books", "reading-posts",
  ]);
  const snapshots = queryClient.getQueriesData<unknown>({
    predicate: ({ queryKey }) => refreshableKeys.has(String(queryKey[0]))
      && (queryKey[0] !== "book" || queryKey[1] === updatedBook.id),
  });
  for (const [queryKey, data] of snapshots) {
    if (data) queryClient.setQueryData(queryKey, updateBookSummaries(data, updatedBook));
  }
  return () => {
    for (const [queryKey, data] of snapshots) queryClient.setQueryData(queryKey, data);
  };
}

function invalidateBookMetadataConsumers(queryClient: QueryClient) {
  for (const queryKey of [
    ["book"], ["books"], ["display-books"], ["booklists"], ["booklist"], ["booklist-books"],
    ["categories"], ["category"], ["category-books"], ["global-search-books"], ["global-search-notes"],
    ["annotation-books"], ["annotations"], ["notes-feed-books"], ["reading-posts"], ["file-task-history"],
  ]) void queryClient.invalidateQueries({ queryKey });
}

export function BookMetadataEditor({ book, onClose, onCompleted, onSavedImmediately, onSaveFailed }: {
  book: Book | null;
  layout?: "page" | "detail";
  onClose: () => void;
  onCompleted: (message: string) => void;
  onSavedImmediately: (message: string) => void;
  onSaveFailed: (message: string) => void;
}) {
  const { t, locale } = useI18n();
  const { can } = usePermissions();
  const canEdit = can("library.edit");
  const queryClient = useQueryClient();
  const bookId = book?.id;
  const contentSource: ContentMetadataSource | undefined = bookId ? { type: "BOOK", id: bookId } : undefined;
  const initializedBookId = useRef<string | null>(null);
  const editedFields = useRef(new Set<keyof EditableMetadata>());
  const [resetCoverOpen, setResetCoverOpen] = useState(false);
  const [conflictConfirm, setConflictConfirm] = useState<{ conflicts: FileConflict[] } | null>(null);
  const query = useQuery({
    queryKey: ["book-metadata", bookId, locale],
    queryFn: () => api.getBookMetadata(bookId ?? ""),
    enabled: Boolean(bookId),
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[1] === bookId ? previousData : undefined),
  });
  const knowledgeQuery = useQuery({
    queryKey: ["book-knowledge-draft", bookId, locale],
    queryFn: ({ signal }) => api.getBookKnowledge(bookId ?? "", signal),
    enabled: Boolean(bookId) && can("knowledge.view"),
    retry: false,
    placeholderData: (previousData, previousQuery) => (previousQuery?.queryKey[1] === bookId ? previousData : undefined),
  });
  const [knowledgeDraft, setKnowledgeDraft] = useState<BookKnowledgeDraft>();
  const knowledgeEdited = useRef(false);
  const [knowledgeTerms, setKnowledgeTerms] = useState<string[]>();
  const knowledgeTermsEdited = useRef(false);
  const [form, setForm] = useState<EditableMetadata>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { requestCrop, cropDialog } = useCoverCrop();
  const coverInput = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    if (!bookId) {
      initializedBookId.current = null;
      knowledgeEdited.current = false;
      knowledgeTermsEdited.current = false;
      setKnowledgeTerms(undefined);
      setKnowledgeDraft(undefined);
      editedFields.current.clear();
      setForm(empty);
      setConflictConfirm(null);
      setError("");
      return;
    }
    if (!query.data || query.data.id !== bookId) return;

    const listSeparator = locale === "en" ? ", " : "，";
    if (initializedBookId.current !== bookId) {
      initializedBookId.current = bookId;
      knowledgeEdited.current = false;
      knowledgeTermsEdited.current = false;
      setKnowledgeTerms(undefined);
      setKnowledgeDraft(undefined);
      editedFields.current.clear();
      setConflictConfirm(null);
      setForm({
        title: query.data.title,
        subtitle: query.data.subtitle ?? "",
        authors: query.data.authors.join(listSeparator),
        translators: query.data.translators.join(listSeparator),
        language: query.data.language ?? "",
        publisher: query.data.publisher ?? "",
        publishedDate: query.data.publishedDate ?? "",
        identifiers: initialIdentifiers(query.data),
        rating: normalizedRatingValue(query.data.rating) ?? 0,
        description: query.data.description ?? "",
        series: query.data.series ?? "",
        seriesIndex: query.data.seriesIndex?.toString() ?? "",
        tags: query.data.tags.join(listSeparator),
        subjectCodes: query.data.subjectCodes ?? [],
      });
      return;
    }

    setForm((current) => {
      const next = { ...current };
      let changed = false;
      if (!editedFields.current.has("authors")) {
        const nextAuthors = query.data.authors.join(listSeparator);
        if (next.authors !== nextAuthors) {
          next.authors = nextAuthors;
          changed = true;
        }
      }
      if (!editedFields.current.has("translators")) {
        const nextTranslators = query.data.translators.join(listSeparator);
        if (next.translators !== nextTranslators) {
          next.translators = nextTranslators;
          changed = true;
        }
      }
      if (!editedFields.current.has("tags")) {
        const nextTags = query.data.tags.join(listSeparator);
        if (next.tags !== nextTags) {
          next.tags = nextTags;
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [bookId, locale, query.data]);

  const update = (key: keyof MetadataEditorValues, value: string | boolean | number | BookIdentifier[]) => {
    if (key === "publiclyVisible") return;
    editedFields.current.add(key);
    setForm((current) => ({ ...current, [key]: value }));
  };

  const save = (confirmFileConflicts = false) => {
    if (!canEdit || !book || !query.data) return;
    if (hasIncompleteIdentifier(form.identifiers)) {
      setError(t("metadata.edit.fields.identifierIncomplete"));
      return;
    }
    const original = query.data;
    const normalizedIdentifiers = normalizeIdentifiers(form.identifiers);
    const derivedIsbn = normalizedIdentifiers.find((entry) => entry.type.toUpperCase() === "ISBN")?.value || undefined;
    const normalizedRating = normalizedRatingValue(form.rating);
    const originalIdentifiers = initialIdentifiers(original);
    const identifiersChanged = JSON.stringify(normalizedIdentifiers) !== JSON.stringify(originalIdentifiers);
    const ratingChanged = normalizedRating !== normalizedRatingValue(original.rating);
    const subjectChanged = JSON.stringify(form.subjectCodes) !== JSON.stringify(original.subjectCodes ?? []);

    const metadataInput = {
      knowledgeDraft: knowledgeEdited.current ? knowledgeDraft : undefined,
      knowledgeTerms: knowledgeTermsEdited.current ? knowledgeTerms : undefined,
      publiclyVisible: original.publiclyVisible,
      title: form.title.trim(),
      subtitle: form.subtitle.trim() || undefined,
      authors: form.authors.split(/[，,]/).map((value) => value.trim()).filter(Boolean),
      translators: form.translators.split(/[，,]/).map((value) => value.trim()).filter(Boolean),
      language: form.language.trim() || undefined,
      publisher: form.publisher.trim() || undefined,
      publishedDate: form.publishedDate.trim() || undefined,
      isbn: derivedIsbn,
      identifiers: normalizedIdentifiers,
      rating: normalizedRating,
      description: form.description.trim() || undefined,
      series: form.series.trim() || undefined,
      seriesIndex: form.seriesIndex ? Number(form.seriesIndex) : undefined,
      tags: form.tags.split(/[，,;；]/).map((tag) => tag.trim()).filter(Boolean),
      subjectCodes: form.subjectCodes,
      sources: original.sources,
    };
    const sameList = (left: readonly string[], right: readonly string[]) => JSON.stringify(left) === JSON.stringify(right);
    const manualFields = [
      metadataInput.title !== original.title && "title",
      metadataInput.subtitle !== (original.subtitle || undefined) && "subtitle",
      !sameList(metadataInput.authors, original.authors) && "authors",
      !sameList(metadataInput.translators, original.translators) && "translators",
      metadataInput.language !== (original.language || undefined) && "language",
      metadataInput.publisher !== (original.publisher || undefined) && "publisher",
      metadataInput.publishedDate !== (original.publishedDate || undefined) && "publishedDate",
      identifiersChanged && "identifiers",
      ratingChanged && "rating",
      metadataInput.description !== (original.description || undefined) && "description",
      metadataInput.series !== (original.series || undefined) && "series",
      metadataInput.seriesIndex !== (original.seriesIndex ?? undefined) && "seriesIndex",
      !sameList(metadataInput.tags, original.tags) && "tags",
      subjectChanged && "subjectCodes",
    ].filter((field): field is string => Boolean(field));

    const optimisticMetadata: BookMetadata = {
      id: book.id,
      ...metadataInput,
      knowledgeTerms: knowledgeTermsEdited.current ? knowledgeTerms : original.knowledgeTerms,
      sources: { ...original.sources, ...Object.fromEntries(manualFields.map((field) => [field, "MANUAL" as const])) },
    };
    const metadataQueryKey = ["book-metadata", book.id, locale] as const;
    const previousMetadata = queryClient.getQueryData<BookMetadata>(metadataQueryKey);
    queryClient.setQueryData(metadataQueryKey, optimisticMetadata);
    const rollbackBooks = updateCachedBook(
      queryClient,
      visibleBookFromMetadata(book, optimisticMetadata),
    );
    const rollback = () => {
      rollbackBooks();
      queryClient.setQueryData(metadataQueryKey, previousMetadata);
    };

    setBusy(true);
    setError("");

    void api.updateBookMetadata(book, {
      ...metadataInput,
      manualFields,
      writeBack: can("library.files"),
      confirmFileConflicts,
    }).then((result) => {
      queryClient.setQueryData(["book-metadata", book.id, locale], result.metadata);
      queryClient.removeQueries({
        queryKey: ["book-metadata", book.id],
        predicate: (item) => item.queryKey[2] !== locale,
      });
      updateCachedBook(queryClient, visibleBookFromMetadata(book, result.metadata));
      invalidateBookMetadataConsumers(queryClient);
      void queryClient.invalidateQueries({ queryKey: ["book", book.id] });
      if (metadataInput.knowledgeDraft) {
        queryClient.setQueryData(["book-knowledge-draft", book.id, locale], metadataInput.knowledgeDraft);
        queryClient.removeQueries({
          queryKey: ["book-knowledge-draft", book.id],
          predicate: (item) => item.queryKey[2] !== locale,
        });
        void queryClient.invalidateQueries({ queryKey: ["book-knowledge"] });
      }
      setConflictConfirm(null);
      onSavedImmediately(t("metadata.edit.feedback.saved"));
      onClose();
    }).catch((reason) => {
      rollback();
      if (
        !confirmFileConflicts
        && reason instanceof ApiRequestError
        && reason.status === 409
        && (Boolean(reason.conflicts?.length) || reason.code === "FILE_OPERATION_CONFLICT")
      ) {
        setConflictConfirm({
          conflicts: reason.conflicts?.length
            ? reason.conflicts
            : [{ code: "TARGET_EXISTS", message: reason.message }],
        });
        return;
      }
      setConflictConfirm(null);
      const message = reason instanceof Error ? reason.message : t("metadata.edit.feedback.saveFailed");
      setError(message);
      onSaveFailed(t("metadata.edit.feedback.saveFailedRestored", { message }));
    }).finally(() => {
      setBusy(false);
    });
  };

  const readSource = async () => {
    if (!book) return;
    setBusy(true);
    setError("");
    try {
      const source = await api.getBookBibliographySource(book.id);
      setForm((current) => {
        if (!current.subjectCodes.length && source.subjectCodes?.length) editedFields.current.add("subjectCodes");
        return {
          ...current,
          description: current.description || source.description || "",
          subjectCodes: current.subjectCodes.length ? current.subjectCodes : source.subjectCodes ?? [],
        };
      });
      onCompleted(t("metadata.edit.feedback.sourceLoaded"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("metadata.edit.feedback.sourceFailed"));
    } finally {
      setBusy(false);
    }
  };

  const replaceCover = async (file: File) => {
    if (!canEdit || !book) return;
    setBusy(true);
    setError("");
    try {
      const blob = await requestCrop(file);
      if (!blob) return;
      await api.updateBookCover(book.id, blob);
      onCompleted(t("metadata.edit.cover.savedNotice"));
      await query.refetch();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("metadata.edit.cover.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const editorActions: ReactNode = (
    <>
      <Button color="inherit" onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
      <Button
        variant="contained"
        disabled={!canEdit || busy || !form.title.trim() || !form.authors.trim()}
        onClick={() => save(false)}
      >
        {busy ? t("common.saving") : t("common.save")}
      </Button>
    </>
  );

  return (
    <Stack spacing={3}>
      {cropDialog}
      <Dialog open={resetCoverOpen} onClose={() => { if (!busy) setResetCoverOpen(false); }} maxWidth="xs" fullWidth>
        <DialogTitle>{t("metadata.edit.cover.resetTitle")}</DialogTitle>
        <DialogContent><Typography>{t("metadata.edit.cover.resetBody")}</Typography></DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setResetCoverOpen(false)}>{t("common.cancel")}</Button>
          <Button
            variant="contained"
            disabled={!canEdit || busy}
            onClick={async () => {
              if (!canEdit || !book) return;
              setBusy(true);
              setError("");
              try {
                await api.resetBookCover(book.id);
                setResetCoverOpen(false);
                await query.refetch();
                await queryClient.invalidateQueries({
                  predicate: ({ queryKey }) => [
                    "book", "books", "display-books", "global-search-books", "categories", "category",
                    "category-books", "booklists", "booklist", "booklist-books", "annotations", "annotation-books",
                  ].includes(String(queryKey[0])),
                });
                onCompleted(t("metadata.edit.cover.resetSuccess"));
              } catch (reason) {
                setResetCoverOpen(false);
                setError(reason instanceof Error ? reason.message : t("metadata.edit.cover.resetFailed"));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? t("metadata.edit.cover.resetting") : t("metadata.edit.cover.resetConfirm")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(conflictConfirm)} onClose={() => { if (!busy) setConflictConfirm(null); }} maxWidth="sm" fullWidth>
        <DialogTitle>{t("metadata.edit.fileConflict.title")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2}>
            <Typography>{t("metadata.edit.fileConflict.description")}</Typography>
            <Stack spacing={1}>
              {(conflictConfirm?.conflicts ?? []).map((conflict, index) => (
                <Alert key={`${conflict.code}-${conflict.path ?? index}`} severity="warning">
                  <Stack spacing={0.5}>
                    <Typography variant="body2">{conflict.message}</Typography>
                    {conflict.path && (
                      <Box
                        component="code"
                        sx={{
                          fontFamily: tokens.typography.fontFamily.mono,
                          fontSize: tokens.typography.fontSize.caption,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {conflict.path}
                      </Box>
                    )}
                  </Stack>
                </Alert>
              ))}
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setConflictConfirm(null)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy} onClick={() => save(true)}>
            {busy ? t("common.saving") : t("metadata.edit.fileConflict.confirm")}
          </Button>
        </DialogActions>
      </Dialog>

      {query.isPending ? (
        <Stack sx={{ py: 8, alignItems: "center" }}><CircularProgress /></Stack>
      ) : query.isError ? (
        <Alert severity="error">{t("metadata.edit.readMetadataError")}</Alert>
      ) : (
        <MetadataEditorForm
          value={form}
          onChange={update}
          disabled={!canEdit || busy}
          aiEnabled={canEdit}
          aiContentSource={contentSource}
          actions={editorActions}
          knowledgeAvailable={can("knowledge.view")}
          knowledgeTerms={knowledgeTermsEdited.current ? knowledgeTerms : query.data?.knowledgeTerms}
          onKnowledgeTermsChange={(next) => { knowledgeTermsEdited.current = true; setKnowledgeTerms(next); }}
          knowledgeDraft={knowledgeEdited.current ? knowledgeDraft : knowledgeQuery.data}
          onKnowledgeChange={(next) => { knowledgeEdited.current = true; setKnowledgeDraft(next); }}
          knowledgeLoading={knowledgeQuery.isPending}
          knowledgeError={knowledgeQuery.isError ? t("metadata.edit.knowledgeError") : undefined}
          onRetryKnowledge={() => { void knowledgeQuery.refetch(); }}
          coverUrl={query.data?.coverUrl ?? book?.coverUrl}
          coverAlt={t("metadata.edit.cover.currentAlt")}
          coverDetails={book?.format ? <Chip label={book.format} variant="outlined" size="small" sx={{ maxWidth: "100%" }} /> : undefined}
          coverActions={(
            <>
              <Button variant="outlined" disabled={!canEdit || busy} onClick={() => coverInput.current?.click()}>{t("metadata.edit.cover.replace")}</Button>
              <Button variant="outlined" disabled={busy} onClick={() => void readSource()}>{t("metadata.edit.cover.readSource")}</Button>
              <Button color="inherit" disabled={!canEdit || busy} onClick={() => setResetCoverOpen(true)}>{t("metadata.edit.cover.reset")}</Button>
              <input
                ref={coverInput}
                hidden
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={!canEdit || busy}
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  const file = event.target.files?.[0];
                  if (file) void replaceCover(file);
                  event.target.value = "";
                }}
              />
            </>
          )}
          extraFields={() => (
            <ThemaSubjectField
              value={form.subjectCodes}
              disabled={!canEdit || busy}
              contentSource={contentSource}
              onChange={(subjectCodes) => {
                editedFields.current.add("subjectCodes");
                setForm((current) => ({ ...current, subjectCodes }));
              }}
            />
          )}
        />
      )}
      {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    </Stack>
  );
}
