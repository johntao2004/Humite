import { usePermissions } from "../../auth/permissions";
import { AiAssistantButton } from "../ai/AiAssistant";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useId, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../api/client";
import { useAuth } from "../../auth/AuthContext";
import { BookCatalogEmptyState } from "../../components/BookCatalogEmptyState";
import { BookCardPresentation } from "../../components/BookCardPresentation";
import { articleGridSx } from "../../components/bookGrid";
import { PageBackAction, PageContainer, PageHeader } from "../../components/PageHeader";
import { tokens } from "../../theme/tokens";
import { Form, Input, Select, Skeleton } from "../../ui/antd";
import { Button } from "../../ui/buttons";
import { Alert, Chip } from "../../ui/feedback";
import { Drawer } from "../../ui/overlays";
import { Box, Stack, Typography } from "../../ui/primitives";
import { articles } from "../content/api";
import { reviewMarkdownToHtml } from "../reviews/markdown";
import { MarkdownEditor } from "../content/MarkdownEditor";
import { getPostLabels, postHref, postSections, readingPosts, type PostDraft, type PostFilter, type PostKind, type ReadingPost } from "./posts-api";
import { formatDate, toLocaleLower } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import type { AppLocale } from "../../i18n/types";
import "../content/content.css";
import "./notes.css";

const proseClass = "bk-content-prose bk-markdown-prose bk-article-markdown-preview";
const UNAVAILABLE_SOURCE_TITLES = new Set(["原文不可用", "Source unavailable"]);
function plainExcerpt(markdown: string, locale: AppLocale) {
  return new DOMParser().parseFromString(reviewMarkdownToHtml(markdown, locale), "text/html").body.textContent?.replace(/\s+/gu, " ").trim() ?? "";
}

export function usePostCollection(kind: PostFilter, enabled = true) {
  const { user } = useAuth();
  const { locale } = useI18n();
  return useInfiniteQuery({
    queryKey: ["reading-posts", user?.id, kind, locale],
    queryFn: ({ pageParam }) => readingPosts.list(kind, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    enabled: Boolean(user) && enabled,
  });
}

export function PostCard({ post }: { post: ReadingPost }) {
  const { locale, t } = useI18n();
  const labels = getPostLabels(locale);
  const { user } = useAuth();
  const sourceUnavailable = UNAVAILABLE_SOURCE_TITLES.has(post.sourceTitle) || post.sourceTitle === t("notes.posts.sourceUnavailable");
  const book = useQuery({ queryKey: ["book", post.sourceId, user?.id, locale], queryFn: () => api.getBook(post.sourceId), enabled: post.kind === "BOOK" && !sourceUnavailable, retry: false });
  const articleList = useQuery({ queryKey: ["post-source-articles", user?.id], queryFn: articles.list, enabled: post.kind === "ARTICLE" });
  const coverUrl = post.kind === "BOOK" ? book.data?.coverUrl : articleList.data?.find(article => article.id === post.sourceId)?.cover_url;
  return <BookCardPresentation variant="article" href={postHref(post)} book={{ id: post.id, title: post.title, author: `${labels[post.kind]} · ${post.sourceTitle}`, coverUrl: coverUrl || undefined }} description={plainExcerpt(post.excerpt, locale)} />;
}

export function ReadingPosts({ kind }: { kind: PostFilter }) {
  const { t } = useI18n();
  const query = usePostCollection(kind);
  const posts = query.data?.pages.flatMap(page => page.items) ?? [];
  return <>
    {query.isPending ? <Skeleton active /> : query.isError ? <Stack spacing={2} sx={{ alignItems: "flex-start" }}><Alert severity="error">{t("notes.posts.loadError")}</Alert><Button onClick={() => void query.refetch()}>{t("common.retry")}</Button></Stack>
      : posts.length === 0 ? <BookCatalogEmptyState title={t("notes.posts.empty")} />
        : <Box component="section" aria-label={t("notes.posts.listAriaLabel")} sx={articleGridSx}>{posts.map(post => <PostCard key={`${post.kind}:${post.id}`} post={post} />)}</Box>}
    {query.hasNextPage && <Button sx={{ mt: `${tokens.spacing[6]}px` }} disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>{t("notes.posts.loadMore")}</Button>}
  </>;
}

export function ReadingPostPage() {
  const { locale, t } = useI18n();
  const labels = getPostLabels(locale);
  const { can } = usePermissions();
  const { user } = useAuth();
  const { kind: routeKind, postId = "" } = useParams();
  const kind: PostKind = routeKind === "article" ? "ARTICLE" : "BOOK";
  const validKind = routeKind === "article" || routeKind === "book";
  const query = useQuery({ queryKey: ["reading-post", user?.id, kind, postId, locale], queryFn: () => readingPosts.get(kind, postId), enabled: Boolean(user) && validKind });
  const [editing, setEditing] = useState(false);
  const html = useMemo(() => reviewMarkdownToHtml(query.data?.markdown ?? "", locale), [locale, query.data?.markdown]);
  const post = query.data;
  const failed = !validKind || query.isError || (!query.isPending && !post);
  const returnTo = failed ? "/annotations" : `/annotations/${postSections[kind]}?view=posts`;
  return <PageContainer>
    {(!validKind || query.isPending || query.isError || !post) && <PageBackAction to={returnTo}>{t("notes.posts.backToReadingNotes")}</PageBackAction>}
    {!validKind ? <Alert severity="error">{t("notes.posts.notFound")}</Alert> : query.isPending ? <Skeleton active /> : query.isError || !post ? <Stack spacing={2} sx={{ alignItems: "flex-start" }}><PageHeader title={t("notes.posts.cannotRead")} /></Stack> : <>
      <PageHeader back={<PageBackAction inline to={returnTo}>{t("notes.posts.backToReadingNotes")}</PageBackAction>} title={post.title} action={post.userId === user?.id && can("notes.edit") ? <Button variant="contained" onClick={() => setEditing(true)}>{t("notes.posts.editButton")}</Button> : undefined} />
      <Stack direction="row" sx={{ flexWrap: "wrap", alignItems: "center", gap: `${tokens.spacing[3]}px`, mb: `${tokens.spacing[6]}px` }}>
        <Chip label={labels[kind]} size="small" variant="outlined" />
        <Button component={Link} to={kind === "BOOK" ? `/library/books/${post.sourceId}` : `/articles/${post.sourceId}`}>{post.sourceTitle}</Button>
        <Typography color="text.secondary" variant="body2">{post.authorName} · {formatDate(post.updatedAt, locale)} · {post.visibility === "PRIVATE" ? t("notes.posts.visibilityPrivate") : t("notes.posts.visibilityLibrary")}</Typography>
      </Stack>
      <Box component="article" aria-label={t("notes.posts.bodyAriaLabel")} className={proseClass} sx={{ maxWidth: `${tokens.layout.readingMax}px`, minWidth: 0, mx: "auto" }} dangerouslySetInnerHTML={{ __html: html }} />
      {editing && <PostEditor key={`${kind}:${post.id}`} saved={post} initialKind={kind} onClose={() => setEditing(false)} onSaved={() => setEditing(false)} />}
    </>}
  </PageContainer>;
}

export function PostEditor({ saved, initialKind, initialSourceId, sourceTitle, allowKindChange = false, onClose, onSaved, persist }: {
  saved?: ReadingPost; initialKind: PostKind; initialSourceId?: string; sourceTitle?: string; allowKindChange?: boolean; onClose: () => void; onSaved: (post: ReadingPost) => void;
  persist?: (draft: PostDraft) => Promise<ReadingPost>;
}) {
  const { locale, t } = useI18n();
  const labels = getPostLabels(locale);
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const formId = useId();
  const { can } = usePermissions();
  const [draft, setDraft] = useState<PostDraft>(() => ({ kind: saved?.kind ?? initialKind, sourceId: saved?.sourceId ?? initialSourceId ?? "", title: saved?.title ?? "", markdown: saved?.markdown ?? "", visibility: saved?.visibility ?? "PRIVATE" }));
  const [fullscreen, setFullscreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const sourceSearch = useDeferredValue(search.trim());
  const fixedSource = Boolean(initialSourceId);
  const selectedBook = useQuery({ queryKey: ["book", initialSourceId, user?.id, locale], queryFn: () => api.getBook(initialSourceId!), enabled: fixedSource && !sourceTitle && initialKind === "BOOK" });
  const selectedArticle = useQuery({ queryKey: ["post-source-article", initialSourceId, user?.id], queryFn: () => articles.get(initialSourceId!), enabled: fixedSource && !sourceTitle && initialKind === "ARTICLE" });
  const sourceBooks = useQuery({ queryKey: ["post-source-books", user?.id, sourceSearch, locale], queryFn: () => api.listBooks({ q: sourceSearch || undefined, limit: 30 }), enabled: !saved && !fixedSource && draft.kind === "BOOK" });
  const sourceArticles = useQuery({ queryKey: ["post-source-articles", user?.id], queryFn: articles.list, enabled: !saved && !fixedSource && draft.kind === "ARTICLE" });
  const normalizedSearch = toLocaleLower(sourceSearch, locale);
  const sources = draft.kind === "BOOK" ? (sourceBooks.data?.items ?? []) : (sourceArticles.data ?? []).filter(article => toLocaleLower(`${article.title} ${article.author}`, locale).includes(normalizedSearch));
  const sourceLoading = draft.kind === "BOOK" ? sourceBooks.isPending : sourceArticles.isPending;
  const sourceFailed = draft.kind === "BOOK" ? sourceBooks.isError : sourceArticles.isError;
  const change = (patch: Partial<PostDraft>) => setDraft(current => ({ ...current, ...patch }));
  const save = async () => {
    if (busy) return;
    if (!draft.sourceId || !draft.title.trim() || !draft.markdown.trim()) { setFullscreen(false); setError(t("notes.posts.editor.validationRequired")); return; }
    const requestLocale = locale;
    setBusy(true); setError("");
    try {
      const post = persist ? await persist(draft) : saved ? await readingPosts.update(saved, draft) : await readingPosts.create(draft);
      queryClient.setQueryData(["reading-post", user?.id, post.kind, post.id, requestLocale], post);
      void queryClient.invalidateQueries({ queryKey: ["reading-post", user?.id, post.kind, post.id] });
      void queryClient.invalidateQueries({ queryKey: ["reading-posts", user?.id] });
      void queryClient.invalidateQueries({ queryKey: ["book-reviews", user?.id] });
      onSaved(post);
    } catch (failure) { setError(failure instanceof Error && failure.message.trim() ? failure.message : t("notes.posts.editor.saveFailed")); }
    finally { setBusy(false); }
  };
  return <Drawer anchor="right" open title={saved ? t("notes.posts.editor.editTitle") : t("notes.posts.editor.createTitle")} closeLabel={t("notes.posts.editor.closeLabel")} destroyOnHidden onClose={() => !busy && onClose()}
    className={`bk-post-editor${fullscreen ? " bk-post-editor-fullscreen" : ""}`}
    slotProps={{ paper: { sx: { width: fullscreen ? "100vw" : `min(100vw, ${tokens.layout.touchTarget * 16}px)` } } }}
    footer={<Stack direction="row" sx={{ justifyContent: "flex-end", flexWrap: "wrap", gap: `${tokens.spacing[3]}px` }}><Button aria-pressed={fullscreen} onClick={() => setFullscreen(value => !value)}>{fullscreen ? t("notes.posts.editor.exitFullscreen") : t("notes.posts.editor.fullscreen")}</Button><Button variant="contained" type="submit" form={formId} loading={busy} aria-label={t("notes.posts.editor.saveAriaLabel")}>{t("common.save")}</Button></Stack>}>
    <Form
      id={formId}
      layout="vertical"
      noValidate
      onFinish={() => void save()}
      style={{
        paddingBlock: tokens.spacing[4],
        paddingInline: "var(--bk-drawer-gutter)",
        display: "flex",
        flexDirection: "column",
        gap: tokens.spacing[5],
        minWidth: 0,
        width: "100%",
        maxWidth: fullscreen ? `${tokens.layout.readingMax}px` : "none",
        marginInline: "auto",
        flex: 1,
      }}
    >
      {error && <Alert severity="error">{error}</Alert>}
      {fullscreen && <Typography color="text.secondary">{draft.title || t("notes.posts.editor.untitled")} · {labels[draft.kind]}</Typography>}
      <Box hidden={fullscreen} sx={{ display: fullscreen ? "none" : "grid", gap: `${tokens.spacing[2]}px` }}>
      {saved || fixedSource ? <Typography color="text.secondary">{t("notes.posts.editor.sourceSummary", { kind: labels[draft.kind], title: saved?.sourceTitle || sourceTitle || selectedBook.data?.title || selectedArticle.data?.title || t("notes.posts.editor.loadingSource") })}</Typography> : <>
        {allowKindChange && (
          <Form.Item label={t("notes.posts.editor.sourceLabel")}>
            <Select
              aria-label={t("notes.posts.editor.sourceLabel")}
              value={draft.kind}
              disabled={busy}
              onChange={(value) => { change({ kind: value as PostKind, sourceId: "" }); setSearch(""); }}
              options={[
                { value: "BOOK", label: t("notes.common.book") },
                { value: "ARTICLE", label: t("notes.common.article") },
              ]}
            />
          </Form.Item>
        )}
        <Form.Item label={t("notes.posts.editor.searchPlaceholder")} htmlFor={`${formId}-search`}>
          <Input id={`${formId}-search`} value={search} disabled={busy} onChange={(event) => { setSearch(event.target.value); change({ sourceId: "" }); }} />
        </Form.Item>
        <Form.Item label={t("notes.posts.editor.relatedTarget", { kind: labels[draft.kind] })} htmlFor={`${formId}-source`}>
          <Select
            id={`${formId}-source`}
            aria-label={t("notes.posts.editor.relatedTarget", { kind: labels[draft.kind] })}
            value={draft.sourceId}
            disabled={busy || sourceLoading || sourceFailed}
            onChange={(value) => change({ sourceId: value })}
            options={[
              { value: "", label: t("notes.posts.editor.selectPlaceholder"), disabled: true },
              ...sources.map((source) => ({ value: source.id, label: source.title })),
            ]}
          />
          {sourceLoading && <Typography role="status" color="text.secondary">{t("notes.posts.editor.searchingSources")}</Typography>}
          {sourceFailed && <Alert severity="error">{t("notes.posts.editor.searchSourcesError")}<Button onClick={() => void (draft.kind === "BOOK" ? sourceBooks.refetch() : sourceArticles.refetch())}>{t("common.retry")}</Button></Alert>}
          {!sourceLoading && !sourceFailed && sources.length === 0 && <Typography color="text.secondary">{t("notes.posts.editor.noMatchingSources")}</Typography>}
        </Form.Item>
      </>}
      <Form.Item label={t("notes.posts.editor.titleLabel")} htmlFor={`${formId}-title`} required>
        <Input id={`${formId}-title`} disabled={busy} value={draft.title} maxLength={200} onChange={(event) => change({ title: event.target.value })} />
      </Form.Item>
      <Form.Item label={t("notes.posts.editor.visibilityLabel")} htmlFor={`${formId}-visibility`}>
        <Select
          id={`${formId}-visibility`}
          aria-label={t("notes.posts.editor.visibilityLabel")}
          value={draft.visibility}
          disabled={busy}
          onChange={(value) => change({ visibility: value })}
          options={[
            { value: "PRIVATE", label: t("notes.posts.visibilityPrivate") },
            { value: "LIBRARY", label: t("notes.posts.visibilityLibrary") },
          ]}
        />
      </Form.Item>
      </Box>
      {draft.kind === "BOOK" && can("notes.edit") && <Box><AiAssistantButton source="NOTE_DRAFT" label={t("notes.posts.editor.aiWritingAssistant")} draft={draft.markdown} disabled={busy} onApply={text => change({ markdown: text })} /></Box>}
      <Stack spacing={1} sx={{ minHeight: 0, flex: 1 }}><Typography component="label">{t("notes.posts.editor.bodyLabel")}</Typography><MarkdownEditor label={t("notes.posts.editor.bodyEditorLabel")} mode="note" value={draft.markdown} onChange={markdown => change({ markdown })} disabled={busy} maxLength={500_000} placeholder={t("notes.posts.editor.bodyPlaceholder")} /></Stack>
    </Form>
  </Drawer>;
}
