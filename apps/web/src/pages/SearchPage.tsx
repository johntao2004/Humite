import { usePermissions } from "../auth/permissions";
import { EmptyState } from "../ui/empty-state";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { PageContainer, PageHeader } from "../components/PageHeader";
import { BookCardPresentation } from "../components/BookCardPresentation";
import { articleGridSx, bookGridSx } from "../components/bookGrid";
import { Alert } from "@/ui/feedback";
import { Button } from "@/ui/buttons";
import { Box, Stack, Typography } from "@/ui/primitives";
import type { Book, BookPage, DisplayBook, DisplayBookPage } from "../domain/types";
import { articleCollections } from "../features/article-collections/api";
import { articles } from "../features/content/api";
import { articleNotesApi } from "../features/notes/api";
import { collectNotes, noteSourceHref } from "../features/notes/note-records";
import { postHref, readingPosts } from "../features/notes/posts-api";
import { useI18n } from "../i18n/I18nContext";
import { toLocaleLower } from "../i18n/format";
import { tokens } from "../theme/tokens";
import { knowledgeKey } from "./knowledge-graph-model";

export function SearchPage() {
  const { t, locale } = useI18n();
  const { user, ready } = useAuth();
  const { can } = usePermissions();
  const canSearch = !user || can("library.search.view");
  const canQueryPrivateLibrary = !user || can("library.query");
  const showArticles = Boolean(user) && can("articles.view");
  const showArticleCollections = Boolean(user) && can("articles.collections.view");
  const showNotes = Boolean(user) && can("notes.view");
  const showArticleNotes = Boolean(user) && can("notes.articles.view");
  const showPosts = Boolean(user) && can("notes.posts.view");
  const showBooklists = !user || can("booklists.view");
  const showKnowledge = Boolean(user) && can("knowledge.view");
  const [params] = useSearchParams();
  const query = (params.get("q") ?? "").trim();
  const audience = user?.id ?? "anonymous";
  const enabled = ready && canSearch && Boolean(query);
  const normalizedQuery = toLocaleLower(query, locale);
  const matches = (values: (string | null | undefined)[]) =>
    toLocaleLower(values.filter(Boolean).join(" "), locale).includes(normalizedQuery);
  // 各搜索源保留服务端可见性规则；匿名用户不请求私人目录或批注，且缓存键不得跨身份共用。
  // Every source keeps its server-side visibility rules. Never query the private
  // catalog or annotations for anonymous visitors, or share their cache keys.
  const books = useInfiniteQuery({
    queryKey: ["global-search-books", audience, query, locale], enabled: enabled && canQueryPrivateLibrary,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }): Promise<BookPage | DisplayBookPage> => {
      const input = { q: query, cursor: pageParam, limit: 24, signal };
      if (user) {
        const page = await api.listBooks(input);
        return { ...page, items: page.items.map((book, index) => ({ ...book, available: true, sortOrder: index })) };
      }
      return api.listDisplayBooks(input);
    },
    getNextPageParam: page => page.nextCursor,
  });
  const articleResults = useQuery({ queryKey: ["global-search-articles", audience, locale], queryFn: () => articles.list(), enabled: enabled && showArticles });
  const articleCollectionResults = useQuery({ queryKey: ["global-search-article-collections", audience, query, locale], queryFn: ({ signal }) => articleCollections.list({ q: query, signal }), enabled: enabled && showArticleCollections });
  const notes = useQuery({ queryKey: ["global-search-notes", audience, query, locale], queryFn: () => api.listAnnotations(undefined, query), enabled: enabled && showNotes });
  const articleNotes = useQuery({ queryKey: ["global-search-article-notes", audience, locale], queryFn: () => articleNotesApi.list(), enabled: enabled && showArticleNotes });
  const posts = useQuery({ queryKey: ["global-search-posts", audience, locale], queryFn: () => readingPosts.list("ALL"), enabled: enabled && showPosts });
  const lists = useQuery({ queryKey: ["global-search-booklists", audience, query, locale], queryFn: ({ signal }) => api.listBooklists({ q: query, signal }), enabled: enabled && showBooklists });
  const knowledge = useQuery({ queryKey: ["global-search-knowledge", audience, locale], queryFn: ({ signal }) => api.listBookKnowledge(signal), enabled: enabled && showKnowledge });
  const bookItems = books.data?.pages.flatMap<Book | DisplayBook>(page => page.items) ?? [];
  const articleItems = showArticles
    ? (articleResults.data ?? []).filter(article => matches([article.title, article.author, article.source_url, article.tags, article.excerpt]))
    : [];
  const articleCollectionItems = showArticleCollections ? articleCollectionResults.data?.items ?? [] : [];
  const noteItems = showNotes ? (notes.data ?? []).filter(note => matches([note.bookTitle, note.bookAuthor, note.quote, note.note])) : [];
  const articleNoteItems = showArticleNotes
    ? collectNotes([], articleNotes.data ?? []).filter(note => matches([note.sourceTitle, note.author, note.quote, note.note]))
    : [];
  const postItems = showPosts
    ? (posts.data?.items ?? []).filter(post => matches([post.title, post.sourceTitle, post.authorName, post.excerpt]))
    : [];
  const knowledgeItems = showKnowledge
    ? [...(knowledge.data ?? []).reduce((map, entry) => {
      for (const point of entry.points) {
        if (!point.name.trim() || !matches([point.name, point.quote])) continue;
        const key = knowledgeKey(point.name);
        const current = map.get(key);
        if (current) {
          current.bookIds.add(entry.bookId);
          if (!current.quote && point.quote) current.quote = point.quote;
        } else {
          map.set(key, { key, name: point.name, quote: point.quote, bookIds: new Set([entry.bookId]) });
        }
      }
      return map;
    }, new Map<string, { key: string; name: string; quote: string; bookIds: Set<string> }>()).values()]
    : [];
  const knowledgeHref = (name: string) => `/knowledge-graph?${new URLSearchParams({ q: name }).toString()}`;
  const queries = [
    ...(canQueryPrivateLibrary ? [books] : []),
    ...(showArticles ? [articleResults] : []),
    ...(showArticleCollections ? [articleCollectionResults] : []),
    ...(showNotes ? [notes] : []),
    ...(showArticleNotes ? [articleNotes] : []),
    ...(showPosts ? [posts] : []),
    ...(showBooklists ? [lists] : []),
    ...(showKnowledge ? [knowledge] : []),
  ];
  const listItems = showBooklists ? lists.data?.items ?? [] : [];
  const loading = enabled && queries.some(result => result.isPending);
  const failed = enabled && queries.some(result => result.isError);
  const empty = !bookItems.length && !articleItems.length && !articleCollectionItems.length
    && !noteItems.length && !articleNoteItems.length && !postItems.length
    && !listItems.length && !knowledgeItems.length;
  const sectionSx = { gap: `${tokens.spacing[4]}px`, mt: `${tokens.spacing[8]}px` };
  return <PageContainer>
    <PageHeader title={t("catalog.search.title")} />
    {!query ? <Typography color="text.secondary">{t("catalog.search.emptyQueryHint")}</Typography> : <>
      <Typography color="text.secondary">{t("catalog.search.resultsFor", { query })}</Typography>
      {user && !canQueryPrivateLibrary && <Alert severity="info">{t("catalog.search.noBookPermission")}</Alert>}
      {loading && <Typography role="status" sx={{ mt: `${tokens.spacing[4]}px` }}>{t("catalog.search.searching")}</Typography>}
      {failed && <Alert severity="warning" action={<Button onClick={() => { queries.forEach(result => { if (result.isError) void result.refetch(); }); }}>{t("common.retry")}</Button>}>{t("catalog.search.partialError")}</Alert>}
      {!loading && !failed && empty && <EmptyState title={t("catalog.search.emptyTitle")} />}
      {Boolean(bookItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.books")}</Typography>
        <Box sx={bookGridSx}>{bookItems.map(book => <BookCardPresentation key={book.id} book={book} />)}</Box>
        {books.hasNextPage && <Button disabled={books.isFetchingNextPage} onClick={() => void books.fetchNextPage()}>{t("catalog.search.loadMore")}</Button>}
      </Stack>}
      {Boolean(articleItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.articles")}</Typography>
        <Box sx={articleGridSx}>{articleItems.map(article => <BookCardPresentation
          key={article.id}
          variant="article"
          href={`/articles/${encodeURIComponent(article.id)}`}
          book={{ id: article.id, title: article.title, author: article.author || t("catalog.search.unknownAuthor"), coverUrl: article.cover_url || undefined }}
          description={article.excerpt}
          status={article.visibility === "PUBLIC" ? t("catalog.search.articleMembersOnly") : t("catalog.search.articlePrivate")}
        />)}</Box>
      </Stack>}
      {Boolean(articleCollectionItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.collections")}</Typography>
        {articleCollectionItems.map(collection => <SearchResultItem
          key={collection.id}
          title={collection.title}
          subtitle={collection.ownerDisplayName
            ? t("catalog.search.collectionArticleCountWithOwner", { count: collection.articleCount, owner: collection.ownerDisplayName })
            : t("catalog.search.collectionArticleCount", { count: collection.articleCount })}
          excerpt={collection.description}
          to={`/article-collections/${encodeURIComponent(collection.id)}`}
          actionLabel={t("catalog.search.viewCollection")}
        />)}
      </Stack>}
      {Boolean(noteItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.bookNotes")}</Typography>
        {noteItems.length >= 500 && <Typography color="text.secondary">{t("catalog.search.notesTruncatedHint")}</Typography>}
        {noteItems.map(note => <SearchResultItem
          key={note.id}
          title={note.bookTitle ?? t("catalog.search.notesFallbackTitle")}
          subtitle={note.quote}
          excerpt={note.note}
          to={note.locator ? `/reader/${note.bookId}?locator=${encodeURIComponent(note.locator)}` : `/annotations?bookId=${note.bookId}`}
          actionLabel={t("catalog.search.viewNotes")}
        />)}
      </Stack>}
      {Boolean(articleNoteItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.articleNotes")}</Typography>
        {articleNoteItems.map(note => <SearchResultItem
          key={`${note.sourceId}:${note.id}`}
          title={note.sourceTitle}
          subtitle={note.quote}
          excerpt={note.note}
          to={noteSourceHref(note)}
          actionLabel={t("catalog.search.viewNotes")}
        />)}
      </Stack>}
      {Boolean(postItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.posts")}</Typography>
        {postItems.map(post => <SearchResultItem
          key={`${post.kind}:${post.id}`}
          title={post.title}
          subtitle={`${post.kind === "BOOK" ? t("catalog.search.postKindBook") : t("catalog.search.postKindArticle")} · ${post.sourceTitle}${post.authorName ? ` · ${post.authorName}` : ""}`}
          excerpt={post.excerpt}
          to={postHref(post)}
          actionLabel={t("catalog.search.viewPost")}
        />)}
      </Stack>}
      {Boolean(listItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.booklists")}</Typography>
        {listItems.map(list => <Button key={list.id} component={Link} to={`/booklists/${list.id}`} sx={{ alignSelf: "flex-start" }}>{list.title}</Button>)}
      </Stack>}
      {Boolean(knowledgeItems.length) && <Stack component="section" sx={sectionSx}>
        <Typography component="h2" variant="h4">{t("catalog.search.sections.knowledge")}</Typography>
        {knowledgeItems.map(point => <SearchResultItem
          key={point.key}
          title={point.name}
          subtitle={t("catalog.search.knowledgeRelatedBooks", { count: point.bookIds.size })}
          excerpt={point.quote}
          to={knowledgeHref(point.name)}
          actionLabel={t("catalog.search.viewInKnowledgeGraph")}
        />)}
      </Stack>}
    </>}
  </PageContainer>;
}

function SearchResultItem({ title, subtitle, excerpt, to, actionLabel }: {
  title: string;
  subtitle?: string;
  excerpt?: string;
  to: string;
  actionLabel: string;
}) {
  return <Box sx={{ borderBottom: "1px solid", borderColor: "divider", pb: `${tokens.spacing[4]}px` }}>
    <Typography component="h3" variant="h6">{title}</Typography>
    {subtitle && <Typography>{subtitle}</Typography>}
    {excerpt && <Typography color="text.secondary">{excerpt}</Typography>}
    <Button component={Link} to={to} sx={{ mt: `${tokens.spacing[3]}px` }}>{actionLabel}</Button>
  </Box>;
}
