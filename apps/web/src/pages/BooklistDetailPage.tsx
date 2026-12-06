import { RequestErrorPage } from "./HttpErrorPage";
import { usePermissions } from "../auth/permissions";
// 书单详情将浏览分页与成员管理分离，修改使用当前 revision 而非无条件覆盖。
// Separates booklist browsing pagination from membership edits using the current revision instead of unconditional overwrite.
import { BookGridSkeleton } from "../components/BookGridSkeleton";
import { Alert } from "@/ui/feedback";
import { Box } from "@/ui/primitives";
import { Breadcrumbs } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { CircularProgress } from "@/ui/feedback";
import { FormControl } from "@/ui/primitives";
import { Link as UiLink } from "@/ui/primitives";
import { MenuItem } from "@/ui/primitives";
import { Select } from "@/ui/forms";
import { Snackbar } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Typography } from "@/ui/primitives";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { AddToBooklistDialog } from "../components/AddToBooklistDialog";
import { BooklistFormDialog } from "../components/BooklistFormDialog";
import { BookCatalogEmptyState } from "../components/BookCatalogEmptyState";
import { BooklistOrganizerDrawer } from "../components/BooklistOrganizerDrawer";
import { BrowseBookCard, CoverMosaic, VisibilityChip } from "../components/CatalogDiscoveryCards";
import { bookGridSx } from "../components/bookGrid";
import { PageBackAction, PageContainer, PageTitle } from "../components/PageHeader";
import type { BooklistDetail, BrowseBook } from "../domain/types";
import { useInfiniteScrollTrigger } from "../hooks/useInfiniteScrollTrigger";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

export function BooklistDetailPage() {
  const { t, locale } = useI18n();
  const { booklistId = "" } = useParams();
  const { user, ready } = useAuth();
  const { can } = usePermissions();
  const location = useLocation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const returnTo = safeReturnTo((location.state as { returnTo?: string } | null)?.returnTo ?? params.get("from"));
  const [editOpen, setEditOpen] = useState(false);
  const [organizerOpen, setOrganizerOpen] = useState(false);
  const [addBook, setAddBook] = useState<BrowseBook | null>(null);
  const [notice, setNotice] = useState("");
  const query = params.get("q") ?? "";
  const deferredQuery = useDeferredValue(query);
  const format = params.get("format") ?? "ALL";
  const audienceKey = user?.id ?? "anonymous";
  const detailQuery = useQuery({ queryKey: ["booklist", booklistId, audienceKey, locale], queryFn: () => api.getBooklist(booklistId), enabled: ready && Boolean(booklistId) });
  const booksQuery = useInfiniteQuery({
    queryKey: ["booklist-books", booklistId, audienceKey, deferredQuery, format, locale],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) => api.listBooklistBooks({
      id: booklistId,
      q: deferredQuery.trim() || undefined,
      format: format === "ALL" ? undefined : format as "EPUB" | "PDF",
      cursor: pageParam,
      limit: 36,
      signal,
    }),
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: ready && Boolean(booklistId),
  });
  const books = useMemo(() => booksQuery.data?.pages.flatMap((page) => page.items) ?? [], [booksQuery.data]);
  const loadNextPage = useCallback(() => {
    if (booksQuery.hasNextPage && !booksQuery.isFetchingNextPage) void booksQuery.fetchNextPage();
  }, [booksQuery.fetchNextPage, booksQuery.hasNextPage, booksQuery.isFetchingNextPage]);
  const { triggerRef, supported } = useInfiniteScrollTrigger({ enabled: Boolean(booksQuery.hasNextPage && !booksQuery.isFetchingNextPage), onLoadMore: loadNextPage });

  const updateDetail = (detail: BooklistDetail, message: string) => {
    queryClient.setQueryData(["booklist", booklistId, audienceKey, locale], detail);
    queryClient.removeQueries({
      queryKey: ["booklist", booklistId, audienceKey],
      predicate: (item) => item.queryKey[3] !== locale,
    });
    setNotice(message);
    void queryClient.invalidateQueries({ queryKey: ["booklists"] });
    void queryClient.invalidateQueries({ queryKey: ["booklist-books", booklistId] });
  };

  const updateParam = (key: string, value: string, defaultValue?: string) => {
    const next = new URLSearchParams(params);
    if (!value || value === defaultValue) next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };

  if (detailQuery.isPending) return <PageContainer><PageBackAction to={returnTo}>{t("catalog.booklists.backToBooklists")}</PageBackAction><Stack sx={{ alignItems: "center", py: `${tokens.spacing[20]}px` }}><CircularProgress /></Stack></PageContainer>;
  if (detailQuery.isError || !detailQuery.data) return <RequestErrorPage error={detailQuery.error} retrying={detailQuery.isFetching} onRetry={() => void detailQuery.refetch()} back={<PageBackAction to={returnTo}>{t("catalog.booklists.backToBooklists")}</PageBackAction>} />;
  const booklist = detailQuery.data;
  const coverColumnMaxWidth = tokens.spacing[24] * 3;
  const ownerLabel = booklist.ownerDisplayName
    ? t("catalog.booklists.ownerCreatedBy", { name: booklist.ownerDisplayName })
    : t("catalog.booklists.ownerShared");

  return (
    <PageContainer>
      <Stack direction="row" sx={{ alignItems: "center", gap: "12px", mb: `${tokens.spacing[5]}px`, minWidth: 0 }}>
        <PageBackAction inline to={returnTo}>{t("catalog.booklists.backToBooklists")}</PageBackAction>
        <Breadcrumbs sx={{ mb: 0, minWidth: 0 }}>
          <UiLink component={Link} to={returnTo} underline="hover" color="inherit">{t("catalog.booklists.breadcrumbRoot")}</UiLink>
          <Typography color="text.primary">{booklist.title}</Typography>
        </Breadcrumbs>
      </Stack>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: `minmax(${tokens.layout.bookCardMinWidth}px, ${coverColumnMaxWidth}px) minmax(0, 1fr)` }, gap: { xs: `${tokens.spacing[6]}px`, md: `${tokens.spacing[10]}px` }, alignItems: "stretch", mb: `${tokens.spacing[10]}px` }}>
        <CoverMosaic books={booklist.previewBooks} label={t("catalog.booklists.coverAriaLabel", { title: booklist.title })} />
        <Stack sx={{ justifyContent: "center", alignItems: "flex-start", gap: `${tokens.spacing[4]}px`, py: { sm: `${tokens.spacing[6]}px` } }}>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px`, alignItems: "center" }}>
            <VisibilityChip visibility={booklist.visibility} />
          </Stack>
          <PageTitle>{booklist.title}</PageTitle>
          <Typography color="text.secondary" sx={{ maxWidth: 720 }}>{booklist.description || t("catalog.booklists.emptyDescription")}</Typography>
          <Typography variant="body2" color="text.secondary">{t("catalog.booklists.metaSummary", { owner: ownerLabel, count: booklist.bookCount })}</Typography>
          {(booklist.editable && can("booklists.edit")) ? (
            <Stack direction={{ xs: "column", sm: "row" }} sx={{ width: { xs: "100%", sm: "auto" }, gap: `${tokens.spacing[3]}px`, mt: `${tokens.spacing[2]}px` }}>
              <Button variant="contained" onClick={() => setOrganizerOpen(true)}>{t("catalog.booklists.organizeButton")}</Button>
              <Button variant="outlined" onClick={() => setEditOpen(true)}>{t("catalog.booklists.editButton")}</Button>
            </Stack>
          ) : null}
        </Stack>
      </Box>
      {booklist.hiddenPublicBookCount > 0 ? <Alert severity="warning" sx={{ mb: `${tokens.spacing[6]}px` }}>{t("catalog.booklists.hiddenPublicWarning", { count: booklist.hiddenPublicBookCount })}</Alert> : null}
      <Stack direction={{ xs: "column", sm: "row" }} sx={{ justifyContent: "space-between", alignItems: { xs: "stretch", sm: "center" }, gap: `${tokens.spacing[3]}px`, mb: `${tokens.spacing[4]}px` }}>
        <Typography variant="h4" component="h2">{t("catalog.booklists.contentHeading")}</Typography>
        <Stack direction={{ xs: "column", sm: "row" }} sx={{ gap: `${tokens.spacing[3]}px` }}>
          <FormControl sx={{ minWidth: tokens.spacing[24] + tokens.spacing[8] }}>
            <Select label={t("catalog.filters.formatLabel")} value={format} onChange={(event: { target: { value: string } }) => updateParam("format", event.target.value, "ALL")}>
              <MenuItem value="ALL">{t("catalog.filters.formatAll")}</MenuItem><MenuItem value="EPUB">EPUB</MenuItem><MenuItem value="PDF">PDF</MenuItem>
            </Select>
          </FormControl>
        </Stack>
      </Stack>
      {booksQuery.isPending ? (
        <BookGridSkeleton label={t("catalog.booklists.loadingContentLabel")} />
      ) : booksQuery.isError && !booksQuery.data ? (
        <Alert severity="error" action={<Button color="inherit" onClick={() => void booksQuery.refetch()}>{t("common.retry")}</Button>}>{t("catalog.booklists.contentLoadError")}</Alert>
      ) : books.length ? (
        <Box sx={bookGridSx}>
          {books.map((book) => <BrowseBookCard key={book.id} book={book} onAdd={user && can("booklists.edit") ? setAddBook : undefined} />)}
        </Box>
      ) : (
        <BookCatalogEmptyState title={query || format !== "ALL" ? t("catalog.booklists.emptyFiltered") : t("catalog.booklists.emptyBooks")}
          action={(booklist.editable && can("booklists.edit")) && !query && format === "ALL" ? <Button variant="contained" onClick={() => setOrganizerOpen(true)}>{t("catalog.booklists.organizeButton")}</Button> : undefined}
        />
      )}
      {booksQuery.hasNextPage && !booksQuery.isFetchNextPageError ? <Stack ref={triggerRef} sx={{ alignItems: "center", py: `${tokens.spacing[8]}px` }}>{booksQuery.isFetchingNextPage ? <CircularProgress size={24} /> : supported ? <Typography variant="caption" color="text.disabled">{t("catalog.booklists.scrollHint")}</Typography> : <Button onClick={loadNextPage}>{t("catalog.library.loadMore")}</Button>}</Stack> : null}
      {booksQuery.isFetchNextPageError ? <Alert severity="warning" sx={{ mt: `${tokens.spacing[6]}px` }} action={<Button color="inherit" onClick={() => void booksQuery.fetchNextPage()}>{t("catalog.library.reload")}</Button>}>{t("catalog.booklists.nextPageError")}</Alert> : null}
      {(booklist.editable && can("booklists.edit")) ? <BooklistOrganizerDrawer open={organizerOpen} booklist={booklist} onClose={() => setOrganizerOpen(false)} onChanged={updateDetail} /> : null}
      {(booklist.editable && can("booklists.edit")) ? (
        <BooklistFormDialog
          open={editOpen}
          initial={booklist}
          onClose={() => setEditOpen(false)}
          onSaved={(detail, message) => { setEditOpen(false); updateDetail(detail, message); }}
          onDeleted={(message) => { setEditOpen(false); navigate(returnTo); setNotice(message); }}
        />
      ) : null}
      {addBook ? <AddToBooklistDialog open bookId={addBook.id} bookTitle={addBook.title} onClose={() => setAddBook(null)} onCompleted={setNotice} /> : null}
      <Snackbar open={Boolean(notice)} autoHideDuration={4200} onClose={() => setNotice("")} message={notice} />
    </PageContainer>
  );
}

function safeReturnTo(value: string | null | undefined) {
  if (value === "/discover" || value?.startsWith("/discover?")) return value;
  return "/discover?tab=booklists";
}
