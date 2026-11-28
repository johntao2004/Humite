import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../auth/AuthContext";
import { AnnotationNoteMarkdown, annotationNotePlainText } from "../../components/AnnotationNoteMarkdown";
import { BookCatalogEmptyState } from "../../components/BookCatalogEmptyState";
import { tokens } from "../../theme/tokens";
import { DataTable, Skeleton } from "../../ui/antd";
import { Button } from "../../ui/buttons";
import { Alert } from "../../ui/feedback";
import { Select } from "../../ui/forms";
import { Box, MenuItem, Stack, Typography } from "../../ui/primitives";
import { useIsMobileViewport } from "../../ui/ResponsiveList";
import { articleNotesApi, listCompleteBookNotes } from "./api";
import { articles as articleCatalog } from "../content/api";
import { NotesMasonry } from "./NotesMasonry";
import { collectNotes, noteSourceHref, type NoteRecord } from "./note-records";
import { getPostLabels, type PostFilter } from "./posts-api";
import { PostCard, usePostCollection } from "./ReadingPosts";
import { compareLocaleText, formatDate } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import { useEmptyStateCopy } from "../../ui/empty-state-copy";

function compareIsoStrings(left: string, right: string): number {
  return left === right ? 0 : left < right ? -1 : 1;
}

export function NotesFeed({ kind }: { kind: PostFilter }) {
  const { locale, t } = useI18n();
  const emptyStateCopy = useEmptyStateCopy();
  const labels = useMemo(() => getPostLabels(locale), [locale]);
  const { user } = useAuth();
  const isMobile = useIsMobileViewport();
  const [, setParams] = useSearchParams();
  const [source, setSource] = useState("ALL");
  const [view, setView] = useState("cards");
  const [sort, setSort] = useState("recent");
  const [tag, setTag] = useState("ALL");
  const activeView = isMobile ? "cards" : view;
  const books = useQuery({ queryKey: ["notes-feed-books", user?.id, locale], queryFn: listCompleteBookNotes, enabled: Boolean(user) && kind !== "ARTICLE" });
  const articles = useQuery({ queryKey: ["article-notes", user?.id], queryFn: articleNotesApi.list, enabled: Boolean(user) && kind !== "BOOK" });
  const posts = usePostCollection("ALL", kind === "ALL");
  const catalog = useQuery({ queryKey: ["post-source-articles", user?.id], queryFn: articleCatalog.list, enabled: Boolean(user) && kind !== "BOOK" });
  const articleTags = useMemo(
    () => new Map((catalog.data ?? []).map(article => [article.id, article.tags.split(/[,，、;；\n]/u).map(value => value.trim()).filter(Boolean)])),
    [catalog.data],
  );
  const tags = useMemo(
    () => [...new Set([...articleTags.values()].flat())].sort((left, right) => compareLocaleText(left, right, locale)),
    [articleTags, locale],
  );
  const notes = useMemo(() => collectNotes(kind !== "ARTICLE" ? books.data ?? [] : [], kind !== "BOOK" ? articles.data ?? [] : [], locale), [books.data, articles.data, kind, locale]);
  const allPosts = useMemo(() => (kind === "ALL" ? posts.data?.pages.flatMap(page => page.items) ?? [] : []), [kind, posts.data]);
  const sources = useMemo(
    () => [...new Map([...notes, ...allPosts].map(item => [`${item.kind}:${item.sourceId}`, { title: item.sourceTitle, kind: item.kind }])).entries()],
    [notes, allPosts],
  );
  const filtered = useMemo(() => notes
    .filter(note => (source === "ALL" || source === `${note.kind}:${note.sourceId}`)
      && (tag === "ALL" || (note.kind === "ARTICLE" && articleTags.get(note.sourceId)?.includes(tag))))
    .sort((a, b) => sort === "oldest" ? compareIsoStrings(a.updatedAt, b.updatedAt) : compareIsoStrings(b.updatedAt, a.updatedAt)),
    [notes, source, tag, articleTags, sort],
  );
  const postItems = useMemo(() => (kind === "ALL"
    ? allPosts.filter(post => (source === "ALL" || source === `${post.kind}:${post.sourceId}`)
      && (tag === "ALL" || (post.kind === "ARTICLE" && articleTags.get(post.sourceId)?.includes(tag))))
    : []), [kind, allPosts, source, tag, articleTags]);
  const openSource = (note: NoteRecord) => setParams(previous => {
    const next = new URLSearchParams(previous); next.set("view", "annotations");
    next.delete("bookId"); next.delete("articleId");
    next.set(note.kind === "BOOK" ? "bookId" : "articleId", note.sourceId); return next;
  });
  const pending = (kind !== "ARTICLE" && books.isPending) || (kind !== "BOOK" && articles.isPending) || (kind === "ALL" && posts.isPending);
  const failed = (kind !== "ARTICLE" && books.isError) || (kind !== "BOOK" && articles.isError) || (kind === "ALL" && posts.isError);
  const items = useMemo(() => [
    ...filtered.map(note => ({ key: `${note.kind}:${note.sourceId}:${note.id}`, time: note.updatedAt, content: <NoteCard note={note} onOpen={() => openSource(note)} /> })),
    ...postItems.map(post => ({ key: `post:${post.kind}:${post.id}`, time: post.updatedAt, content: <PostCard post={post} /> })),
  ].sort((a, b) => sort === "oldest" ? compareIsoStrings(a.time, b.time) : compareIsoStrings(b.time, a.time)), [filtered, postItems, sort]);
  return <>
    <Box component="section" aria-label={t("notes.feed.filterAriaLabel")} sx={{ mb: `${tokens.spacing[6]}px` }}>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: isMobile ? "minmax(0, 1fr)" : "repeat(2, minmax(0, 1fr))", md: `repeat(${tags.length > 0 ? 4 : 3}, minmax(0, 1fr))` }, alignItems: "center", gap: `${tokens.spacing[3]}px` }}>
      <Select label={t("notes.feed.sourceLabel")} aria-label={t("notes.feed.sourceLabel")} value={source} onChange={event => setSource(event.target.value)} sx={{ minWidth: 0, width: "100%", gridColumn: { xs: "1 / -1", md: "auto" } }}>
        <MenuItem value="ALL">{t("notes.feed.allSources")}</MenuItem>{sources.map(([id, item]) => <MenuItem key={id} value={id}>{kind === "ALL" ? `${labels[item.kind]} · ` : ""}{item.title}</MenuItem>)}
      </Select>
      {tags.length > 0 && <Select label={t("notes.feed.tagLabel")} value={tag} onChange={event => setTag(event.target.value)} sx={{ minWidth: 0, width: "100%", gridColumn: { xs: "1 / -1", md: "auto" } }}><MenuItem value="ALL">{t("notes.feed.allTags")}</MenuItem>{tags.map(value => <MenuItem key={value} value={value}>{value}</MenuItem>)}</Select>}
      <Select label={t("notes.feed.sortLabel")} aria-label={t("notes.feed.sortLabel")} sx={{ minWidth: 0, width: "100%" }} value={sort} onChange={event => setSort(event.target.value)}><MenuItem value="recent">{t("notes.feed.sortRecent")}</MenuItem><MenuItem value="oldest">{t("notes.feed.sortOldest")}</MenuItem></Select>
      {!isMobile && <Select label={t("notes.feed.viewLabel")} aria-label={t("notes.feed.viewLabel")} sx={{ minWidth: 0, width: "100%" }} value={view} onChange={event => setView(event.target.value)}><MenuItem value="cards">{t("notes.feed.viewCards")}</MenuItem><MenuItem value="table">{t("notes.feed.viewTable")}</MenuItem></Select>}
      </Box>
    </Box>
    {pending ? <Box role="status" aria-label={kind === "ARTICLE" ? t("notes.feed.loadingArticles") : t("notes.feed.loadingAll")}><Skeleton active /></Box> : failed ? <Stack spacing={2}><Alert severity="error">{t("notes.feed.loadError")}</Alert><Button onClick={() => { if (kind !== "ARTICLE") void books.refetch(); if (kind !== "BOOK") void articles.refetch(); if (kind === "ALL") void posts.refetch(); }}>{t("common.retry")}</Button></Stack>
      : !items.length ? <BookCatalogEmptyState title={emptyStateCopy.readingNotes} />
        : activeView === "table" ? <>
          <DataTable<NoteRecord> key={`${kind}:${source}:${tag}:${sort}`} aria-label={t("notes.feed.tableAriaLabel")} rowKey={note => `${note.kind}:${note.sourceId}:${note.id}`} dataSource={filtered} scroll={{ x: tokens.layout.annotationCardMinWidth * 2 }} columns={[
            { title: t("notes.feed.colSource"), key: "source", width: tokens.spacing[24] * 2, render: (_, note) => <Button onClick={() => openSource(note)}>{note.sourceTitle}</Button> },
            { title: t("notes.feed.colQuote"), dataIndex: "quote", ellipsis: true }, { title: t("notes.feed.colNote"), dataIndex: "note", ellipsis: true, render: (value?: string) => value ? annotationNotePlainText(value, locale) : "" },
            { title: t("notes.feed.colDate"), dataIndex: "updatedAt", width: tokens.spacing[24], render: value => formatDate(value, locale) },
            { title: t("notes.feed.colLocation"), key: "location", width: tokens.spacing[24], render: (_, note) => <Button component={Link} to={noteSourceHref(note)}>{t("notes.feed.locationAction")}</Button> },
          ]} />
          {postItems.length > 0 && <Box sx={{ mt: `${tokens.spacing[6]}px` }}><NotesMasonry label={t("notes.feed.postsSectionLabel")} items={items.filter(item => item.key.startsWith("post:"))} /></Box>}
        </> : <NotesMasonry label={t("notes.feed.cardsSectionLabel")} items={items} />}
    {kind === "ALL" && posts.hasNextPage && <Button disabled={posts.isFetchingNextPage} onClick={() => void posts.fetchNextPage()}>{t("notes.feed.morePosts")}</Button>}
  </>;
}

function NoteCard({ note, onOpen }: { note: NoteRecord; onOpen: () => void }) {
  const { locale, t } = useI18n();
  const labels = getPostLabels(locale);
  return <Box component="article" aria-label={t("notes.feed.cardAriaLabel", { title: note.sourceTitle })} sx={{ p: `${tokens.spacing[5]}px`, bgcolor: "background.paper", border: 1, borderColor: "divider", borderRadius: `${tokens.radius.md}px`, overflowWrap: "anywhere", minWidth: 0 }}>
    <Typography variant="caption" color="primary.main">{labels[note.kind]} · {note.note ? t("notes.feed.cardKindNote") : t("notes.feed.cardKindExcerpt")}</Typography>
    <Typography component="h2" variant="h5" sx={{ mt: `${tokens.spacing[2]}px`, mb: `${tokens.spacing[4]}px` }}><Box component="button" type="button" onClick={onOpen} sx={{ appearance: "none", border: 0, bgcolor: "transparent", p: 0, font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer" }} aria-label={note.kind === "BOOK" ? t("notes.feed.openBookNotesAriaLabel", { title: note.sourceTitle }) : t("notes.feed.openArticleNotesAriaLabel", { title: note.sourceTitle })}>{note.sourceTitle}</Box></Typography>
    {note.quote && <Typography component="blockquote" sx={{ m: 0, pl: `${tokens.spacing[3]}px`, borderLeft: "2px solid var(--color-primary)", color: "text.secondary", display: "-webkit-box", WebkitLineClamp: 6, WebkitBoxOrient: "vertical", overflow: "hidden", whiteSpace: "pre-wrap" }}>{note.quote}</Typography>}
    {note.note && <Box sx={{ mt: `${tokens.spacing[4]}px`, maxHeight: "18em", overflow: "hidden" }}><AnnotationNoteMarkdown markdown={note.note} sx={{ overflowWrap: "anywhere" }} /></Box>}
    <Typography component="time" variant="caption" color="text.secondary" dateTime={note.updatedAt} sx={{ display: "block", mt: `${tokens.spacing[5]}px` }}>{formatDate(note.updatedAt, locale)}</Typography>
  </Box>;
}
