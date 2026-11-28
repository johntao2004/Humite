// 按文章分组展示当前用户的独立阅读笔记，只提供回到原文的定位链接。
// Groups the current user's independent article notes and links back to their exact source locations.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Alert, Chip, CircularProgress } from "@/ui/feedback";
import { Box, CardActionArea, CardContent, Stack, Typography } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Card } from "@/ui/cards";
import { BookCatalogEmptyState } from "../../components/BookCatalogEmptyState";
import { annotationColorBackground, annotationColorHex } from "../../domain/annotation-colors";
import { groupAnnotations } from "../../domain/annotation-groups";
import type { Entry } from "../content/api";
import { articleNotesApi, type ArticleNoteGroup } from "./api";
import { tokens } from "../../theme/tokens";
import { Dropdown } from "../../ui/antd";
import { collectNotes, downloadNotes } from "./note-records";
import { formatDate } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";

function compareIsoStringsDesc(left: string, right: string): number {
  return left === right ? 0 : left > right ? -1 : 1;
}

type GroupedEntry = { annotation: Entry; ids: string[]; notes: string[]; latestAt: string };
type ArticleNotesView = ArticleNoteGroup & { groupedAnnotations: GroupedEntry[] };

export function ArticleNotes({
  userId,
  articleId,
  onOpen,
}: {
  userId: string;
  articleId?: string;
  onOpen: (articleId: string) => void;
}) {
  const { t } = useI18n();
  const query = useQuery({
    queryKey: ["article-notes", userId],
    queryFn: articleNotesApi.list,
    enabled: userId !== "anonymous",
  });
  const articles = useMemo(() => (query.data ?? [])
    .map((article) => {
      const annotations = sortEntries(article.annotations);
      return { ...article, annotations, groupedAnnotations: groupEntries(annotations) };
    })
    .filter((article) => article.groupedAnnotations.length > 0)
    .sort((left, right) => compareIsoStringsDesc(left.annotations[0].createdAt, right.annotations[0].createdAt)), [query.data]);

  if (query.isPending) return <Loading />;
  if (query.isError) return <Alert severity="error">{t("notes.articleNotes.loadError")}</Alert>;
  if (articleId) {
    const article = articles.find((item) => item.articleId === articleId);
    return article ? <ArticleNoteDetail article={article} /> : <Alert severity="error">{t("notes.articleNotes.notFound")}</Alert>;
  }
  if (articles.length === 0) return <BookCatalogEmptyState title={t("notes.articleNotes.empty")} />;

  return (
    <Box component="section" aria-label={t("notes.articleNotes.listAriaLabel")} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "repeat(2, minmax(0, 1fr))", xl: "repeat(3, minmax(0, 1fr))" }, gap: `${tokens.spacing[5]}px` }}>
      {articles.map((article) => <ArticleNoteCard key={article.articleId} article={article} onOpen={() => onOpen(article.articleId)} />)}
    </Box>
  );
}

function ArticleNoteCard({ article, onOpen }: { article: ArticleNotesView; onOpen: () => void }) {
  const { t } = useI18n();
  const [failedCover, setFailedCover] = useState(false);
  const cover = article.coverUrl && !failedCover ? (
    <Box component="img" src={article.coverUrl} alt={t("notes.articleNotes.coverAlt", { title: article.title })} loading="lazy" decoding="async" onError={() => setFailedCover(true)} sx={{ display: "block", width: "100%", aspectRatio: "2.35 / 1", objectFit: "cover", bgcolor: "background.default" }} />
  ) : (
    <Stack role="img" aria-label={t("notes.articleNotes.noCoverAriaLabel", { title: article.title })} sx={{ width: "100%", aspectRatio: "2.35 / 1", bgcolor: "background.default", alignItems: "center", justifyContent: "center" }}>
      <Typography variant="body2" color="text.secondary">{t("notes.articleNotes.cardPlaceholder")}</Typography>
    </Stack>
  );

  return (
    <Card variant="outlined" sx={{ overflow: "hidden", height: "100%" }}>
      <CardActionArea onClick={onOpen} aria-label={t("notes.articleNotes.openAriaLabel", { title: article.title })} sx={{ height: "100%", alignItems: "stretch" }}>
        {cover}
        <CardContent sx={{ minWidth: 0, display: "flex", flexDirection: "column", gap: `${tokens.spacing[2]}px` }}>
          <Typography component="h2" variant="h5" title={article.title} noWrap>{article.title}</Typography>
          <Typography variant="body2" color="text.secondary" noWrap>{article.author || t("notes.common.unknownAuthor")}</Typography>
          <Stack direction="row" sx={{ mt: `${tokens.spacing[2]}px` }}>
            <Chip size="small" label={t("notes.articleNotes.noteCount", { count: article.groupedAnnotations.length })} />
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

function ArticleNoteDetail({ article }: { article: ArticleNotesView }) {
  const { locale, t } = useI18n();
  const [failedCover, setFailedCover] = useState(false);
  const cover = article.coverUrl && !failedCover ? (
    <Box component="img" src={article.coverUrl} alt={t("notes.articleNotes.coverAlt", { title: article.title })} onError={() => setFailedCover(true)} sx={{ display: "block", width: "100%", maxWidth: `${tokens.layout.annotationCardMinWidth}px`, aspectRatio: "2.35 / 1", objectFit: "cover", borderRadius: `${tokens.radius.lg}px` }} />
  ) : null;

  return (
    <>
      <Stack direction={{ xs: "column", md: "row" }} sx={{ alignItems: { xs: "stretch", md: "flex-end" }, gap: `${tokens.spacing[5]}px`, mb: `${tokens.spacing[6]}px` }}>
        {cover}
        <Box sx={{ minWidth: 0 }}>
          <Typography component="h2" variant="h4" sx={{ fontSize: { xs: tokens.typography.fontSize.title, sm: tokens.typography.fontSize.headingSm }, overflowWrap: "anywhere" }}>{article.title}</Typography>
          <Typography color="text.secondary" sx={{ mt: `${tokens.spacing[2]}px` }}>{t("notes.articleNotes.metaSummary", { author: article.author || t("notes.common.unknownAuthor"), count: article.groupedAnnotations.length })}</Typography>
        </Box>
        <Dropdown trigger={["click"]} menu={{ items: [{ key: "md", label: t("notes.articleNotes.exportMarkdown") }, { key: "csv", label: t("notes.articleNotes.exportCsv") }], onClick: ({ key }) => downloadNotes(collectNotes([], [article], locale), key as "md" | "csv", locale) }}><Button variant="outlined">{t("notes.articleNotes.exportButton")}</Button></Dropdown>
      </Stack>
      <Stack component="section" aria-label={t("notes.articleNotes.detailAriaLabel", { title: article.title })} sx={{ gap: `${tokens.spacing[4]}px` }}>
        {article.groupedAnnotations.map((group, index) => <ArticleAnnotationEntry key={group.annotation.id} group={group} index={article.groupedAnnotations.length - index} articleId={article.articleId} />)}
      </Stack>
    </>
  );
}

function ArticleAnnotationEntry({ group, index, articleId }: { group: GroupedEntry; index: number; articleId: string }) {
  const { locale, t } = useI18n();
  const entry = group.annotation;
  const notes = group.notes.filter(note => note.trim()).join("\n\n");
  const sourceHref = `/articles/${encodeURIComponent(articleId)}?locator=${encodeURIComponent(entry.locator)}`;
  const entryLabel = entry.type === "NOTE"
    ? t("notes.articleNotes.types.NOTE")
    : entry.style === "UNDERLINE"
      ? t("notes.articleNotes.types.UNDERLINE")
      : entry.style === "BOLD"
        ? t("notes.articleNotes.types.BOLD")
        : t("notes.articleNotes.types.HIGHLIGHT");
  return (
    <Box component="article" sx={{ p: { xs: `${tokens.spacing[4]}px`, md: `${tokens.spacing[6]}px` }, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px` }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", gap: `${tokens.spacing[3]}px` }}>
        <Stack direction="row" sx={{ alignItems: "center", gap: `${tokens.spacing[2]}px` }}>
          <Typography variant="caption" color="text.disabled">{String(index).padStart(2, "0")}</Typography>
          <Chip label={entryLabel} size="small" variant={entry.type === "NOTE" ? "filled" : "outlined"} />
        </Stack>
        <Typography variant="caption" color="text.disabled">{formatDate(group.latestAt, locale, { dateStyle: "medium" })}</Typography>
      </Stack>
      {entry.quote && <Typography component="p" sx={{ mt: `${tokens.spacing[4]}px`, fontFamily: tokens.typography.fontFamily.display, fontSize: { xs: tokens.typography.fontSize.titleSm, md: tokens.typography.fontSize.title }, lineHeight: 1.85 }}><Box component="span" sx={quoteStyle(entry)}>{entry.quote}</Box></Typography>}
      {notes && <Box sx={{ mt: `${tokens.spacing[4]}px`, p: `${tokens.spacing[3]}px`, bgcolor: "background.default", borderRadius: `${tokens.radius.md}px` }}><Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: `${tokens.spacing[1]}px` }}>{t("notes.articleNotes.myNoteHeading")}</Typography><Typography sx={{ whiteSpace: "pre-wrap" }}>{notes}</Typography></Box>}
      <Button component={Link} to={sourceHref} variant="outlined" sx={{ mt: `${tokens.spacing[4]}px`, minHeight: `${tokens.spacing[10]}px` }}>{t("notes.common.returnToText")}</Button>
    </Box>
  );
}

function sortEntries(entries: Entry[]) {
  return entries.filter((entry) => entry.type !== "BOOKMARK").sort((left, right) => compareIsoStringsDesc(left.createdAt, right.createdAt));
}

function groupEntries(entries: Entry[]): GroupedEntry[] {
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  return groupAnnotations(entries).map(group => {
    const latestAt = group.ids.reduce((latest, id) => {
      const createdAt = byId.get(id)?.createdAt;
      return createdAt && createdAt > latest ? createdAt : latest;
    }, group.annotation.createdAt);
    return { ...group, latestAt };
  }).sort((left, right) => compareIsoStringsDesc(left.latestAt, right.latestAt));
}

function quoteStyle(entry: Entry) {
  if (entry.style === "HIGHLIGHT") return { bgcolor: annotationColorBackground(entry.color), borderRadius: "var(--radius-md)", boxDecorationBreak: "clone" as const };
  if (entry.style === "UNDERLINE") return { textDecoration: "underline", textDecorationColor: annotationColorHex(entry.color), textDecorationThickness: "3px", textUnderlineOffset: "4px", textDecorationSkipInk: "none", boxDecorationBreak: "clone" as const };
  if (entry.style === "BOLD") return { fontWeight: 700, boxDecorationBreak: "clone" as const };
  return {};
}

function Loading() {
  const { t } = useI18n();
  return <Stack role="status" aria-label={t("notes.articleNotes.loading")} sx={{ py: 10, alignItems: "center", gap: `${tokens.spacing[2]}px` }}><CircularProgress /><Typography color="text.secondary">{t("notes.articleNotes.loading")}</Typography></Stack>;
}
