import { RequestErrorPage } from "./HttpErrorPage";
import { usePermissions } from "../auth/permissions";
import { BookGridSkeleton } from "../components/BookGridSkeleton";
import { KeyboardArrowUpRounded } from "@/ui/icons";
import { CircularProgress } from "@/ui/feedback";
import { Box, Snackbar, Stack, Typography, type UiTheme } from "@/ui/primitives";
import { Button, Fab } from "@/ui/buttons";
import { Tooltip } from "@/ui/feedback";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useCatalogFilterParams } from "../hooks/useCatalogFilterParams";
import { BookCard } from "../components/BookCard";
import { bookGridSx } from "../components/bookGrid";
import { AddToBooklistDialog } from "../components/AddToBooklistDialog";
import { BookUploadDialog } from "../components/BookUploadDialog";
import { useConfirmation } from "../ui/confirmations";
import { BookUploadDraftCard } from "../components/BookUploadDraftCard";
import { FileOperationDialog } from "../components/FileOperationDialog";
import { LibraryCatalogView, useCatalogInfiniteQuery } from "../components/LibraryCatalogView";
import { PageContainer } from "../components/PageHeader";
import { PublicLibraryPage } from "./PublicLibraryPage";
import type { Book, BookUpload, FileOperationType } from "../domain/types";
import { matchesThema } from "../domain/thema";
import { useI18n } from "../i18n/I18nContext";
import { compareLocaleText, toLocaleLower } from "../i18n/format";
import { tokens } from "../theme/tokens";
import { useEmptyStateCopy } from "../ui/empty-state-copy";

export function LibraryPage() {
  const { t } = useI18n();
  const { user, ready } = useAuth();
  const [params] = useSearchParams();
  if (!ready) return <PageContainer><BookGridSkeleton label={t("catalog.library.loadingLabel")} /></PageContainer>;
  return user && params.get("scope") !== "public" ? <MemberLibraryPage key={user.id} /> : <PublicLibraryPage />;
}

function MemberLibraryPage() {
  const { t, locale, messages } = useI18n();
  const emptyCopy = useEmptyStateCopy();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const filterParams = useCatalogFilterParams();
  const { query: rawQuery, categoryId, subjectCode, format, sort, activeCount } = filterParams;
  const location = useLocation();
  const [operation, setOperation] = useState<{ book: Book; type: FileOperationType } | null>(null);
  const editMetadata = (book: Book) => navigate(`/library/books/${book.id}/edit`, { state: { bookReturnTo: `${location.pathname}${location.search}` } });
  const [booklistBook, setBooklistBook] = useState<Book | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [notice, setNotice] = useState("");
  const confirmation = useConfirmation();
  const deleteDraft = (id: string) => confirmation.confirm(({ t: liveT }) => ({
    title: liveT("catalog.library.draftDeleteTitle"),
    content: liveT("catalog.library.draftDeleteContent"),
    okText: liveT("catalog.library.draftDeleteConfirm"),
    cancelText: liveT("common.cancel"),
    okButtonProps: { danger: true },
    onOk: async () => {
      try {
        await api.cancelBookUpload(id);
        queryClient.setQueryData<BookUpload[]>(["book-uploads", user?.id, locale],
          current => current?.filter(upload => upload.id !== id));
        await queryClient.invalidateQueries({ queryKey: ["book-uploads"] });
        setNotice(t("catalog.library.draftDeletedNotice"));
      } catch (error) {
        setNotice(error instanceof Error ? error.message : t("catalog.library.draftDeleteFailed"));
        throw error;
      }
    },
  }));
  const query = toLocaleLower(rawQuery.trim(), locale);
  const deferredQuery = useDeferredValue(query);
  const { can } = usePermissions();
  const canUpload = can("library.upload");
  const canQuery = can("library.query");
  const uploadsQuery = useQuery({
    queryKey: ["book-uploads", user?.id, locale],
    queryFn: api.listBookUploads,
    enabled: Boolean(user?.id && canUpload),
    retry: false,
    refetchInterval: queryState => queryState.state.data?.some(upload =>
      upload.status === "RECEIVING" || upload.status === "INSPECTING" || upload.status === "ENRICHING" || upload.status === "COMMITTING",
    ) ? 1200 : false,
  });

  const isAvailableBook = useCallback((book: Book) => book.status === "AVAILABLE", []);

  // 查询键包含检索、格式和排序；请求接收取消信号，游标页属于该组查询条件。
  // The query key includes search, format and sort; requests receive cancellation signals and cursor pages belong to those filters.
  const {
    query: booksQuery,
    entries: bookEntries,
    items: books,
    loadNextPage,
    triggerRef,
    automaticLoadingSupported,
  } = useCatalogInfiniteQuery({
    queryKey: ["books", deferredQuery, format, sort, categoryId, subjectCode, user?.id, locale],
    enabled: canQuery,
    queryFn: ({ pageParam, signal }) => api.listBooks({
      q: deferredQuery || undefined,
      categoryId: categoryId || undefined,
      subjectCode: subjectCode || undefined,
      format: format === "ALL" ? undefined : format as "EPUB" | "PDF",
      sort,
      cursor: pageParam,
      limit: 36,
      signal,
    }),
    filterItem: isAvailableBook,
  });

  useEffect(() => {
    const updateBackToTopVisibility = () => {
      const nextVisible = window.scrollY > tokens.spacing[20];
      setShowBackToTop((currentVisible) => currentVisible === nextVisible ? currentVisible : nextVisible);
    };

    updateBackToTopVisibility();
    window.addEventListener("scroll", updateBackToTopVisibility, { passive: true });
    return () => window.removeEventListener("scroll", updateBackToTopVisibility);
  }, []);

  const readyUploadDrafts = useMemo(() => (uploadsQuery.data ?? []).filter(upload => upload.status === "READY_FOR_REVIEW"), [uploadsQuery.data]);
  const hasReadyUploadDrafts = canUpload && readyUploadDrafts.length > 0;
  const filteredUploadDrafts = useMemo(() => {
    if (!canUpload || categoryId) return [];
    const matching = readyUploadDrafts.filter(upload => {
      const metadata = upload.draftMetadata ?? upload.detectedMetadata;
      const subjectCodes = upload.draftMetadata?.subjectCodes ?? upload.detectedMetadata?.subjectCodes;
      const searchText = toLocaleLower(
        [upload.originalFilename, metadata?.title, metadata?.subtitle, ...(metadata?.authors ?? []), ...(metadata?.tags ?? []), metadata?.description]
          .filter(Boolean).join(" "),
        locale,
      );
      return (!deferredQuery || searchText.includes(deferredQuery))
        && (format === "ALL" || upload.format === format)
        && matchesThema(subjectCodes, subjectCode);
    });
    return matching.sort((left, right) => {
      const leftMetadata = left.draftMetadata ?? left.detectedMetadata;
      const rightMetadata = right.draftMetadata ?? right.detectedMetadata;
      if (sort === "title") return compareLocaleText(leftMetadata?.title ?? left.originalFilename, rightMetadata?.title ?? right.originalFilename, locale);
      if (sort === "author") return compareLocaleText(leftMetadata?.authors.join(" / ") ?? "", rightMetadata?.authors.join(" / ") ?? "", locale);
      return right.updatedAt.localeCompare(left.updatedAt);
    });
  }, [canUpload, categoryId, deferredQuery, format, locale, readyUploadDrafts, sort, subjectCode]);

  if (booksQuery.isError && !booksQuery.data) return <RequestErrorPage error={booksQuery.error} retrying={booksQuery.isFetching} onRetry={() => void booksQuery.refetch()} />;

  const emptyTitle = activeCount
    ? (hasReadyUploadDrafts ? t("catalog.library.emptyFilteredWithDrafts") : t("catalog.library.emptyFiltered"))
    : (hasReadyUploadDrafts || (canUpload && uploadsQuery.isError) ? t("catalog.library.emptyWithDrafts") : emptyCopy.catalog);

  return (
    <LibraryCatalogView
      sectionTitle={t("catalog.library.sectionTitle")}
      canQuery={canQuery}
      filterParams={filterParams}
      actions={can("library.upload") ? <Button variant="contained" onClick={() => setUploadOpen(true)} sx={{ whiteSpace: "nowrap" }}>{t("catalog.library.uploadButton")}</Button> : undefined}
      beforeSection={
        <>
          {canUpload && uploadsQuery.isError && (
            <Stack role="alert" sx={{ alignItems: "flex-start", gap: `${tokens.spacing[3]}px`, mb: `${tokens.spacing[4]}px` }}>
              <Typography color="error.main">{t("catalog.library.draftsLoadError")}</Typography>
              <Button variant="outlined" disabled={uploadsQuery.isFetching} onClick={() => void uploadsQuery.refetch()}>
                {uploadsQuery.isFetching ? t("common.retrying") : t("common.retry")}
              </Button>
            </Stack>
          )}
          {canUpload && uploadsQuery.isPending && (
            <Stack role="status" aria-label={t("catalog.library.draftsLoadingAriaLabel")} sx={{ minHeight: `${tokens.spacing[16]}px`, alignItems: "center", justifyContent: "center", mb: `${tokens.spacing[4]}px` }}>
              <CircularProgress aria-label={t("catalog.library.draftsLoadingAriaLabel")} />
            </Stack>
          )}
          {filteredUploadDrafts.length > 0 && (
            <Stack component="section" aria-label={t("catalog.library.draftsSectionTitle")} spacing={2} sx={{ mb: `${tokens.spacing[6]}px` }}>
              <Typography variant="h5" component="h2">{t("catalog.library.draftsSectionTitle")}</Typography>
              <Box sx={bookGridSx}>
                {filteredUploadDrafts.map(upload => (
                  <BookUploadDraftCard
                    key={upload.id}
                    upload={upload}
                    onDelete={() => deleteDraft(upload.id)}
                    onOpen={() => navigate(`/library/uploads/${upload.id}`, { state: { bookReturnTo: `${location.pathname}${location.search}` } })}
                  />
                ))}
              </Box>
            </Stack>
          )}
        </>
      }
      entries={bookEntries}
      hasData={Boolean(booksQuery.data)}
      isPending={booksQuery.isPending}
      isError={booksQuery.isError}
      hasNextPage={Boolean(booksQuery.hasNextPage)}
      isFetchingNextPage={booksQuery.isFetchingNextPage}
      isFetchNextPageError={booksQuery.isFetchNextPageError}
      automaticLoadingSupported={automaticLoadingSupported}
      triggerRef={triggerRef}
      onLoadMore={loadNextPage}
      onRetryNextPage={() => void booksQuery.fetchNextPage()}
      summaryText={activeCount > 0 ? (query ? t("catalog.library.summaryFound", { count: books.length }) : t("catalog.library.summaryLoaded", { count: books.length })) : undefined}
      noQueryPermissionMessage={t("catalog.library.noQueryPermission")}
      loadingLabel={t("catalog.library.loadingLabel")}
      loadErrorMessage={t("catalog.library.loadError")}
      nextPageErrorMessage={t("catalog.library.nextPageError")}
      scrollHintText={t("catalog.library.scrollHint")}
      emptyTitle={emptyTitle}
      suppressEmptyState={canUpload && uploadsQuery.isPending}
      footerText={!booksQuery.hasNextPage && books.length > 36 ? t("catalog.library.footerAllLoaded", { count: books.length }) : undefined}
      renderBookCard={book => (
        <BookCard
          book={book}
          onOpen={(selected) => navigate(`/library/books/${selected.id}`, { state: { bookReturnTo: location.pathname + location.search } })}
          onRead={(selected) => navigate(`/reader/${selected.id}`)}
          onAddToBooklist={can("booklists.edit") ? setBooklistBook : undefined}
          onEditMetadata={can("library.edit") ? editMetadata : undefined}
          onFileOperation={can("library.files") || can("library.trash") ? (selected, type) => setOperation({ book: selected, type }) : undefined}
        />
      )}
      afterContainer={
        <>
          <AddToBooklistDialog
            open={Boolean(booklistBook)}
            bookId={booklistBook?.id ?? ""}
            bookTitle={booklistBook?.title ?? ""}
            onClose={() => setBooklistBook(null)}
            onCompleted={(message) => { setBooklistBook(null); setNotice(message); }}
          />
          <FileOperationDialog
            book={operation?.book ?? null}
            type={operation?.type ?? null}
            onClose={() => setOperation(null)}
            onCompleted={(result) => {
              const stageMap = messages.settings.fileOperations.stages;
              const statusMap = messages.settings.fileOperations.statuses;
              const stageLabel = result.stage && result.stage in stageMap
                ? stageMap[result.stage as keyof typeof stageMap]
                : result.status in statusMap
                  ? statusMap[result.status as keyof typeof statusMap]
                  : (result.stage ?? result.status);
              setNotice(result.status === "SUCCEEDED"
                ? t("catalog.library.fileTaskCompleted", { stage: stageLabel })
                : t("catalog.library.fileTaskSubmitted"));
              void queryClient.invalidateQueries({ queryKey: ["books"] });
              void queryClient.invalidateQueries({ queryKey: ["recycle-bin"] });
            }}
          />
          <BookUploadDialog
            open={uploadOpen}
            onClose={() => setUploadOpen(false)}
            onCompleted={(message) => { setNotice(message); void queryClient.invalidateQueries({ queryKey: ["books"] }); }}
          />
          <Snackbar open={Boolean(notice)} autoHideDuration={4500} onClose={() => setNotice("")} message={notice} />
          {showBackToTop && (
            <Tooltip title={t("catalog.library.backToTop")}>
              <Fab
                color="primary"
                size="medium"
                aria-label={t("catalog.library.backToTop")}
                onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
                sx={{
                  position: "fixed",
                  right: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[6]}px` },
                  bottom: { xs: "calc(76px + env(safe-area-inset-bottom, 0px))", sm: `${tokens.spacing[6]}px` },
                  zIndex: (theme: UiTheme) => theme.zIndex.fab,
                  boxShadow: tokens.shadow.popover,
                }}
              >
                <KeyboardArrowUpRounded />
              </Fab>
            </Tooltip>
          )}
        </>
      }
    />
  );
}
