// 按书籍组织当前用户笔记并提供导出，列表与搜索通过私人批注接口。
// Organizes the current user’s notes by book and supports exports through private annotation APIs.
import { BookCover } from "../../components/BookCover";
import { FormatQuoteRounded } from "@/ui/icons";
import { Alert, Chip, CircularProgress } from "@/ui/feedback";
import { Box, CardActionArea, CardContent, Snackbar, Stack, Typography } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Card } from "@/ui/cards";
import type { SxProps, Theme } from "@/ui/primitives";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../../api/client";
import { BookCatalogEmptyState } from "../../components/BookCatalogEmptyState";
import { annotationColorBackground, annotationColorHex } from "../../domain/annotation-colors";
import type { Annotation, AnnotationBookSummary, AnnotationStyle } from "../../domain/types";
import { tokens } from "../../theme/tokens";
import { useEmptyStateCopy } from "../../ui/empty-state-copy";
import { useAuth } from "../../auth/AuthContext";
import { AnnotationNoteMarkdown } from "../../components/AnnotationNoteMarkdown";
import { formatDate } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";

export function BookNotesContent() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const selected = params.get("bookId");
  const select = (id?: string) => setParams(previous => {
    const next = new URLSearchParams(previous);
    if (id) next.set("bookId", id); else next.delete("bookId");
    return next;
  });
  return selected
    ? <BookAnnotations bookId={selected} userId={user?.id ?? "anonymous"} />
    : <AnnotationBooks userId={user?.id ?? "anonymous"} onOpen={select} />;
}

function AnnotationBooks({ userId, onOpen }: { userId: string; onOpen: (bookId: string) => void }) {
  const { locale, t } = useI18n();
  const emptyStateCopy = useEmptyStateCopy();
  const [params] = useSearchParams();
  const search = params.get("q") ?? "";
  const deferredSearch = useDeferredValue(search.trim());
  const query = useInfiniteQuery({
    queryKey: ["annotation-books", userId, deferredSearch, locale],
    queryFn: ({ pageParam }) => api.listAnnotationBooks({ q: deferredSearch || undefined, cursor: pageParam, limit: 36 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: userId !== "anonymous",
  });
  const books = query.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <>
      {query.isPending ? <Loading label={t("notes.bookNotes.loading")} /> : query.isError ? <Alert severity="error">{t("notes.bookNotes.loadError")}</Alert> : books.length === 0 ? (
        <BookCatalogEmptyState title={emptyStateCopy.readingNotes} />
      ) : (
        <>
          <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", lg: "repeat(3, minmax(0, 1fr))", xl: `repeat(auto-fill, minmax(min(100%, ${tokens.layout.annotationCardMinWidth}px), 1fr))` }, gap: 2.5 }}>
            {books.map((book) => <AnnotationBookCard key={book.bookId} book={book} onOpen={() => onOpen(book.bookId)} />)}
          </Box>
          {query.hasNextPage && <Stack sx={{ alignItems: "center", mt: 4 }}><Button variant="outlined" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{query.isFetchingNextPage ? t("notes.bookNotes.loadingMore") : t("notes.bookNotes.loadMore")}</Button></Stack>}
        </>
      )}
    </>
  );
}

function AnnotationBookCard({ book, onOpen }: { book: AnnotationBookSummary; onOpen: () => void }) {
  const { locale, t } = useI18n();
  return (
    <Card variant="outlined" sx={{ overflow: "hidden", transition: "transform 150ms ease, box-shadow 150ms ease", "&:hover": { transform: "translateY(-2px)", boxShadow: tokens.shadow.cover } }}>
      <CardActionArea onClick={onOpen} aria-label={t("notes.feed.openBookNotesAriaLabel", { title: book.bookTitle })} sx={{ height: "100%", alignItems: "stretch" }}>
        <Stack direction="row" sx={{ minHeight: 188 }}>
          <Box sx={{ width: { xs: tokens.spacing[24], sm: 126 }, flexShrink: 0, display: "flex", alignItems: "center", p: `${tokens.spacing[2]}px` }}>
            <BookCover src={book.coverUrl} alt={t("notes.bookNotes.coverAlt", { title: book.bookTitle })} />
          </Box>
          <CardContent sx={{ minWidth: 0, flex: 1, p: { xs: 2, sm: 2.5 }, display: "flex", flexDirection: "column" }}>
            <Typography variant="h4" title={book.bookTitle} sx={{ mb: 0.5, fontSize: { xs: tokens.typography.fontSize.title, sm: tokens.typography.fontSize.headingSm } }} noWrap>{book.bookTitle}</Typography>
            <Typography variant="body2" color="text.secondary" noWrap>{book.bookAuthor}</Typography>
            <Stack direction="row" useFlexGap sx={{ mt: 2, flexWrap: "wrap", gap: 0.75 }}>
              <Chip size="small" label={t("notes.bookNotes.annotationCount", { count: book.annotationCount })} />
              {book.noteCount > 0 && <Chip size="small" variant="outlined" label={t("notes.bookNotes.noteCount", { count: book.noteCount })} />}
            </Stack>
            <Typography variant="caption" color="text.disabled" sx={{ mt: "auto", pt: 2 }}>{t("notes.bookNotes.latestAt", { date: formatDate(book.latestAt, locale, { dateStyle: "medium" }) })}</Typography>
          </CardContent>
        </Stack>
      </CardActionArea>
    </Card>
  );
}

function BookAnnotations({ bookId, userId }: { bookId: string; userId: string }) {
  const { locale, t } = useI18n();
  const emptyStateCopy = useEmptyStateCopy();
  const navigate = useNavigate();
  const [exporting, setExporting] = useState<"DOCX" | "XLSX" | null>(null);
  const [notice, setNotice] = useState("");
  const bookQuery = useQuery({ queryKey: ["book", bookId, userId, locale], queryFn: () => api.getBook(bookId), enabled: userId !== "anonymous" });
  const annotationsQuery = useQuery({ queryKey: ["annotations", bookId, userId], queryFn: () => api.listAnnotations(bookId), enabled: userId !== "anonymous" });
  const annotations = useMemo(() => (annotationsQuery.data ?? [])
    .filter((annotation) => annotation.type !== "BOOKMARK")
    .sort((left, right) => right.createdAt === left.createdAt ? 0 : right.createdAt > left.createdAt ? 1 : -1), [annotationsQuery.data]);

  const exportFile = async (format: "DOCX" | "XLSX") => {
    try {
      setExporting(format);
      const filename = await api.downloadAnnotationExport(bookId, format);
      setNotice(t("notes.bookNotes.exportSuccess", { filename }));
    } catch (error) {
      setNotice(error instanceof Error && error.message.trim() ? error.message : t("notes.bookNotes.exportFailed"));
    } finally {
      setExporting(null);
    }
  };

  if (bookQuery.isPending || annotationsQuery.isPending) return <Loading label={t("notes.bookNotes.loading")} />;
  if (bookQuery.isError || !bookQuery.data || annotationsQuery.isError) return <Alert severity="error">{t("notes.bookNotes.loadBookError")}</Alert>;
  const book = bookQuery.data;

  return (
    <>
      <Stack direction={{ xs: "column", md: "row" }} sx={{ justifyContent: "space-between", alignItems: { xs: "flex-start", md: "flex-end" }, gap: 3, mb: 4 }}>
        <Stack direction="row" spacing={2.5} sx={{ alignItems: "center", minWidth: 0 }}>
          <BookCover src={book.coverUrl} alt={t("notes.bookNotes.coverAlt", { title: book.title })} sx={{ width: `${tokens.spacing[20]}px` }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography component="h2" variant="h4" sx={{ fontSize: { xs: tokens.typography.fontSize.title, sm: tokens.typography.fontSize.headingSm } }}>{book.title}</Typography>
            <Typography color="text.secondary" sx={{ mt: 0.5 }}>{t("notes.bookNotes.bookMeta", { author: book.author, count: annotations.length })}</Typography>
          </Box>
        </Stack>
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ width: { xs: "100%", md: "auto" } }}>
          <Button variant="outlined" onClick={() => navigate(`/reader/${bookId}`)}>{t("notes.common.returnToText")}</Button>
          <Button variant="outlined" disabled={Boolean(exporting)} onClick={() => void exportFile("DOCX")}>{exporting === "DOCX" ? t("notes.bookNotes.exporting") : t("notes.bookNotes.exportWord")}</Button>
          <Button variant="outlined" disabled={Boolean(exporting)} onClick={() => void exportFile("XLSX")}>{exporting === "XLSX" ? t("notes.bookNotes.exporting") : t("notes.bookNotes.exportExcel")}</Button>
        </Stack>
      </Stack>

      {annotations.length === 0 ? (
        <BookCatalogEmptyState title={emptyStateCopy.readingNotes} />
      ) : (
        <Stack spacing={2}>
          {annotations.map((annotation, index) => <AnnotationEntry key={annotation.id} annotation={annotation} index={annotations.length - index} />)}
        </Stack>
      )}
      <Snackbar open={Boolean(notice)} autoHideDuration={4200} onClose={() => setNotice("")} message={notice} />
    </>
  );
}

function AnnotationEntry({ annotation, index }: { annotation: Annotation; index: number }) {
  const { locale, t } = useI18n();
  const styleLabels: Record<AnnotationStyle, string> = {
    HIGHLIGHT: t("notes.bookNotes.styles.HIGHLIGHT"),
    UNDERLINE: t("notes.bookNotes.styles.UNDERLINE"),
    BOLD: t("notes.bookNotes.styles.BOLD"),
  };
  const label = annotation.type === "NOTE" ? t("notes.bookNotes.styles.NOTE") : styleLabels[annotation.style];
  return (
    <Box component="article" sx={{ p: { xs: 2.5, md: 4 }, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: 3 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: 2 }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <Typography variant="caption" color="text.disabled">{String(index).padStart(2, "0")}</Typography>
          <Chip label={label} size="small" variant={annotation.type === "NOTE" ? "filled" : "outlined"} />
        </Stack>
        <Typography variant="caption" color="text.disabled">{formatDate(annotation.createdAt, locale, { dateStyle: "medium" })}</Typography>
      </Stack>
      {annotation.quote && (
        <Stack direction="row" spacing={1.5} sx={{ mt: 2.5, alignItems: "flex-start" }}>
          <FormatQuoteRounded sx={{ color: annotationColorHex(annotation.color), flexShrink: 0 }} />
          <Typography sx={{ fontFamily: tokens.typography.fontFamily.display, fontSize: { xs: 17, md: 19 }, lineHeight: 1.85 }}>
            <Box component="span" sx={quoteStyle(annotation)}>{annotation.quote}</Box>
          </Typography>
        </Stack>
      )}
      {annotation.note && <Box sx={{ mt: 2.5, ml: { xs: 0, sm: 5 }, p: 2, bgcolor: "background.default", borderRadius: 2 }}><Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 0.5 }}>{t("notes.bookNotes.myNoteHeading")}</Typography><AnnotationNoteMarkdown markdown={annotation.note} sx={{ overflowWrap: "anywhere" }} /></Box>}
      <Button component={Link} to={`/reader/${encodeURIComponent(annotation.bookId)}${annotation.locator ? `?locator=${encodeURIComponent(annotation.locator)}` : ""}`} sx={{ mt: `${tokens.spacing[4]}px` }}>{t("notes.common.returnToText")}</Button>
    </Box>
  );
}

function quoteStyle(annotation: Annotation): SxProps<Theme> {
  const style = annotation.style;
  if (style === "HIGHLIGHT") return { bgcolor: annotationColorBackground(annotation.color), borderRadius: "var(--radius-md)", boxDecorationBreak: "clone" };
  if (style === "UNDERLINE") return { textDecoration: "underline", textDecorationColor: annotationColorHex(annotation.color), textDecorationThickness: "3px", textUnderlineOffset: "4px", textDecorationSkipInk: "none", boxDecorationBreak: "clone" };
  return { fontWeight: 700, boxDecorationBreak: "clone" };
}

function Loading({ label }: { label: string }) {
  return <Stack role="status" aria-label={label} sx={{ py: 10, alignItems: "center", gap: `${tokens.spacing[2]}px` }}><CircularProgress /><Typography color="text.secondary">{label}</Typography></Stack>;
}
