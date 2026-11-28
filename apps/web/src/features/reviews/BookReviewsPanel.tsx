import { usePermissions } from "../../auth/permissions";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import { tokens } from "../../theme/tokens";
import { Skeleton } from "../../ui/antd";
import { Button } from "../../ui/buttons";
import { Alert, Chip } from "../../ui/feedback";
import { Box, Stack, Typography } from "../../ui/primitives";
import { PostEditor } from "../notes/ReadingPosts";
import { readingPosts, type PostPage, type ReadingPost } from "../notes/posts-api";
import { reviewMarkdownToHtml } from "./markdown";
import { formatDate } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import "../content/content.css";

export function BookReviewsPanel({ bookId, bookTitle }: { bookId: string; bookTitle?: string }) {
  const { locale, t } = useI18n();
  const { user } = useAuth();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const headingId = useId();
  const queryKey = ["reading-posts", "BOOK", bookId, user?.id, locale] as const;
  const query = useQuery({
    queryKey,
    queryFn: () => readingPosts.listBySource("BOOK", bookId),
    enabled: Boolean(user) && can("notes.view"),
  });
  const [editor, setEditor] = useState<{ saved?: ReadingPost } | null>(null);
  const [notice, setNotice] = useState("");
  const open = (saved?: ReadingPost) => { setEditor({ saved }); setNotice(""); };
  const posts = query.data?.items ?? [];

  if (!user || !can("notes.view")) return null;
  return <Box component="section" aria-labelledby={headingId} sx={{ mt: `${tokens.spacing[10]}px`, pt: `${tokens.spacing[6]}px`, borderTop: 1, borderColor: "divider" }}>
    <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: `${tokens.spacing[3]}px`, mb: `${tokens.spacing[5]}px` }}>
      <Typography id={headingId} variant="h4" component="h2">{t("notes.reviews.heading")}</Typography>
      {can("notes.edit") && <Button variant="outlined" onClick={() => open()}>{t("notes.reviews.writeButton")}</Button>}
    </Stack>
    {notice && <Typography role="status" color="text.secondary" sx={{ mb: `${tokens.spacing[3]}px` }}>{notice}</Typography>}
    {query.isPending ? <Skeleton active /> : query.isError ? <Stack spacing={2} sx={{ alignItems: "flex-start" }}><Alert severity="error">{t("notes.reviews.loadError")}</Alert><Button onClick={() => void query.refetch()}>{t("common.retry")}</Button></Stack>
      : !posts.length ? <Typography color="text.secondary">{t("notes.reviews.empty")}</Typography>
        : <Stack spacing={3}>{posts.map(review => <Box component="article" key={review.id} sx={{ p: { xs: `${tokens.spacing[4]}px`, md: `${tokens.spacing[6]}px` }, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.md}px`, minWidth: 0 }}>
          <Stack direction="row" sx={{ alignItems: "flex-start", justifyContent: "space-between", gap: `${tokens.spacing[3]}px` }}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="h5" component="h3" sx={{ overflowWrap: "anywhere" }}>{review.title}</Typography>
              <Stack direction="row" sx={{ flexWrap: "wrap", alignItems: "center", gap: `${tokens.spacing[2]}px`, mt: `${tokens.spacing[2]}px` }}>
                <Typography variant="caption" color="text.secondary">{review.authorName} · {formatDate(review.updatedAt, locale)}</Typography>
                <Chip size="small" variant="outlined" label={review.visibility === "PRIVATE" ? t("notes.reviews.visibilityPrivate") : t("notes.reviews.visibilityLibrary")} />
              </Stack>
            </Box>
            {review.userId === user.id && can("notes.edit") && <Button variant="outlined" aria-label={t("notes.reviews.editAriaLabel", { title: review.title })} onClick={() => open(review)}>{t("notes.reviews.editButton")}</Button>}
          </Stack>
          <Box className="bk-content-prose bk-markdown-prose bk-article-markdown-preview" sx={{ maxWidth: `${tokens.layout.readingMax}px` }} dangerouslySetInnerHTML={{ __html: reviewMarkdownToHtml(review.markdown ?? "", locale) }} />
        </Box>)}</Stack>}
    {editor && <PostEditor initialKind="BOOK" initialSourceId={bookId} sourceTitle={bookTitle ?? t("notes.common.book")} saved={editor.saved}
      onClose={() => setEditor(null)} onSaved={(savedPost) => {
        queryClient.setQueryData<PostPage>(queryKey, current => ({
          items: [savedPost, ...(current?.items ?? []).filter(item => item.id !== savedPost.id)],
          nextCursor: current?.nextCursor ?? null,
        }));
        setEditor(null);
        setNotice(t("notes.reviews.savedNotice"));
        void queryClient.invalidateQueries({ queryKey: ["reading-posts", "BOOK", bookId] });
        void queryClient.invalidateQueries({ queryKey: ["reading-posts"] });
      }} />}

  </Box>;
}
