import { EmptyState } from "../../ui/empty-state";
import { Alert, CircularProgress } from "@/ui/feedback";
import { Box, List, ListItem, ListItemText, Stack, Typography } from "@/ui/primitives";
import { Button, IconButton } from "@/ui/buttons";
import { Drawer } from "@/ui/overlays";
import { TextField } from "@/ui/forms";
import { ArrowDownwardRounded, ArrowUpwardRounded, DeleteOutlineRounded } from "@/ui/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useEffect, useMemo, useState, type ChangeEvent } from "react";
import { useAuth } from "../../auth/AuthContext";
import { articles, type ArticleSummary } from "../content/api";
import { toLocaleLower } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import { tokens } from "../../theme/tokens";
import {
  articleCollectionError,
  articleCollections,
  isArticleCollectionRevisionConflict,
  type ArticleCollectionDetail,
} from "./api";

export function ArticleCollectionOrganizerDrawer({ open, collection, onClose, onChanged }: {
  open: boolean;
  collection: ArticleCollectionDetail;
  onClose: () => void;
  onChanged: (collection: ArticleCollectionDetail, message: string) => void;
}) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [base, setBase] = useState(collection);
  const [ordered, setOrdered] = useState<ArticleSummary[]>(collection.articles);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const sourceQuery = useQuery({
    queryKey: ["articles", user?.id],
    queryFn: () => articles.list(),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    setBase(collection);
    setOrdered(collection.articles);
    setError("");
    setConflict(false);
  }, [open, collection.id]);

  const currentIds = useMemo(() => new Set(ordered.map((article) => article.id)), [ordered]);
  const queryText = toLocaleLower(deferredQuery.trim(), locale);
  const matches = (sourceQuery.data ?? []).filter((article) => !currentIds.has(article.id)
    && toLocaleLower(`${article.title} ${article.author} ${article.excerpt ?? ""} ${article.tags}`, locale).includes(queryText));
  const blockedPrivate = base.visibility === "MEMBERS" ? matches.filter((article) => article.visibility === "PRIVATE") : [];
  const candidates = base.visibility === "MEMBERS" ? matches.filter((article) => article.visibility !== "PRIVATE") : matches;
  const orderDirty = ordered.some((article, index) => article.id !== base.articles[index]?.id) || ordered.length !== base.articles.length;

  const refreshCaches = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["article-collections"] }),
    queryClient.invalidateQueries({ queryKey: ["article-collection", base.id] }),
    queryClient.invalidateQueries({ queryKey: ["articles"] }),
  ]);

  const refreshConflict = async () => {
    const latest = await articleCollections.get(base.id);
    setBase(latest);
    setConflict(true);
    await refreshCaches();
    return latest;
  };

  const saveOrder = async () => {
    if (!orderDirty || busy) return;
    setBusy(true);
    setError("");
    setConflict(false);
    try {
      const result = await articleCollections.reorder(base.id, ordered.map((article) => article.id), base.revision);
      setBase(result);
      setOrdered(result.articles);
      setConflict(false);
      onChanged(result, t("content.collections.organizer.orderSaved"));
      await refreshCaches();
    } catch (reason) {
      if (isArticleCollectionRevisionConflict(reason)) {
        try {
          await refreshConflict();
          setError(t("content.collections.organizer.conflictOrder"));
        } catch (refreshError) {
          setError(t("content.collections.form.conflictLoadError", {
            reason: articleCollectionError(reason),
            refreshError: articleCollectionError(refreshError),
          }));
        }
      } else {
        setError(articleCollectionError(reason, t("content.collections.organizer.saveOrderFailed")));
      }
    } finally {
      setBusy(false);
    }
  };

  const move = (index: number, offset: -1 | 1) => {
    const target = index + offset;
    if (busy || target < 0 || target >= ordered.length) return;
    const next = [...ordered];
    [next[index], next[target]] = [next[target], next[index]];
    setOrdered(next);
    setConflict(false);
  };

  const addArticle = async (article: ArticleSummary) => {
    if (busy || orderDirty) return;
    setBusy(true);
    setError("");
    try {
      const result = await articleCollections.addArticles(base.id, [article.id], base.revision);
      setBase(result);
      setOrdered(result.articles);
      onChanged(result, t("content.collections.organizer.addedNotice", { title: article.title }));
      await refreshCaches();
    } catch (reason) {
      if (isArticleCollectionRevisionConflict(reason)) {
        try {
          await refreshConflict();
          setError(t("content.collections.organizer.conflictAdd"));
        } catch (refreshError) {
          setError(t("content.collections.form.conflictLoadError", {
            reason: articleCollectionError(reason),
            refreshError: articleCollectionError(refreshError),
          }));
        }
      } else {
        setError(articleCollectionError(reason, t("content.collections.organizer.addFailed")));
      }
    } finally {
      setBusy(false);
    }
  };

  const removeArticle = async (article: ArticleSummary) => {
    if (busy || orderDirty) return;
    setBusy(true);
    setError("");
    try {
      const result = await articleCollections.removeArticle(base.id, article.id, base.revision);
      setBase(result);
      setOrdered(result.articles);
      onChanged(result, t("content.collections.organizer.removedNotice", { title: article.title }));
      await refreshCaches();
    } catch (reason) {
      if (isArticleCollectionRevisionConflict(reason)) {
        try {
          await refreshConflict();
          setError(t("content.collections.organizer.conflictRemove"));
        } catch (refreshError) {
          setError(t("content.collections.form.conflictLoadError", {
            reason: articleCollectionError(reason),
            refreshError: articleCollectionError(refreshError),
          }));
        }
      } else {
        setError(articleCollectionError(reason, t("content.collections.organizer.removeFailed")));
      }
    } finally {
      setBusy(false);
    }
  };

  return <Drawer anchor="right" title={t("content.collections.organizer.drawerTitle", { title: base.title })} closeLabel={t("content.collections.organizer.closeLabel")} open={open} onClose={busy ? undefined : onClose} slotProps={{ paper: { sx: { width: { xs: "100%", md: tokens.layout.readingMax + tokens.spacing[20] * 2 }, maxWidth: "100vw" } } }}>
    <Stack sx={{ minHeight: "100%", p: { xs: `${tokens.spacing[4]}px`, sm: `${tokens.spacing[6]}px` }, gap: `${tokens.spacing[5]}px` }}>
      {error && <Alert severity={conflict ? "warning" : "error"}>{error}</Alert>}
      {base.visibility === "MEMBERS" && <Alert severity="info">{t("content.collections.form.sharedInfo")}</Alert>}
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, .9fr) minmax(0, 1.1fr)" }, gap: `${tokens.spacing[8]}px`, alignItems: "start" }}>
        <Box component="section" aria-labelledby="article-collection-current-heading" sx={{ minWidth: 0 }}>
          <Stack direction={{ xs: "column", sm: "row" }} sx={{ alignItems: { xs: "stretch", sm: "center" }, justifyContent: "space-between", minHeight: tokens.layout.touchTarget, gap: `${tokens.spacing[3]}px`, mb: `${tokens.spacing[3]}px` }}>
            <Typography id="article-collection-current-heading" variant="h5">{t("content.collections.organizer.orderHeading")}</Typography>
            {orderDirty && <Button variant="contained" disabled={busy} onClick={() => void saveOrder()}>{busy ? t("content.collections.organizer.savingOrder") : t("content.collections.organizer.saveOrder")}</Button>}
          </Stack>
          {ordered.length ? <List role="list" aria-label={t("content.collections.organizer.articlesListAriaLabel")} sx={{ p: 0, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, overflow: "hidden" }}>
            {ordered.map((article, index) => <ListItem key={article.id} role="listitem" divider={index < ordered.length - 1} sx={{ gap: `${tokens.spacing[2]}px`, px: `${tokens.spacing[3]}px`, alignItems: "flex-start", "& > .bk-list-item-content": { minWidth: 0 } }}>
              <Box sx={{ width: `${tokens.spacing[20]}px`, flex: "0 0 auto", aspectRatio: "2.35 / 1", borderRadius: `${tokens.radius.md}px`, overflow: "hidden", bgcolor: "background.paper", border: 1, borderColor: "divider" }}>
                {article.cover_url ? <Box component="img" src={article.cover_url} alt="" loading="lazy" sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} /> : <Stack sx={{ height: "100%", alignItems: "center", justifyContent: "center", px: `${tokens.spacing[2]}px` }}><Typography variant="caption" color="text.secondary" sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{article.title}</Typography></Stack>}
              </Box>
              <ListItemText primary={article.title} secondary={article.author} sx={{ minWidth: 0, overflowWrap: "anywhere" }} />
              <Stack sx={{ flexShrink: 0, gap: `${tokens.spacing[1]}px` }}>
                <IconButton aria-label={t("content.collections.organizer.moveUpAriaLabel", { title: article.title })} disabled={busy || index === 0} onClick={() => move(index, -1)}><ArrowUpwardRounded /></IconButton>
                <IconButton aria-label={t("content.collections.organizer.moveDownAriaLabel", { title: article.title })} disabled={busy || index === ordered.length - 1} onClick={() => move(index, 1)}><ArrowDownwardRounded /></IconButton>
                <IconButton aria-label={t("content.collections.organizer.removeAriaLabel", { title: article.title })} disabled={busy || orderDirty} onClick={() => void removeArticle(article)}><DeleteOutlineRounded /></IconButton>
              </Stack>
            </ListItem>)}
          </List> : <EmptyState compact title={t("content.collections.emptyCollection")} />}
          {orderDirty && <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: `${tokens.spacing[2]}px` }}>{t("content.collections.organizer.saveOrderHint")}</Typography>}
        </Box>
        <Stack component="aside" sx={{ minWidth: 0, gap: `${tokens.spacing[3]}px`, position: { md: "sticky" }, top: `${tokens.spacing[6]}px` }}>
          <Stack direction={{ xs: "column", sm: "row" }} sx={{ alignItems: { xs: "stretch", sm: "center" }, minHeight: tokens.layout.touchTarget, gap: `${tokens.spacing[2]}px` }}>
            <Typography variant="h5" sx={{ flexShrink: 0 }}>{t("content.collections.organizer.addHeading")}</Typography>
            <TextField aria-label={t("content.collections.organizer.searchAriaLabel")} placeholder={t("content.collections.organizer.searchPlaceholder")} value={query} onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)} sx={{ flex: 1, minWidth: 0 }} />
          </Stack>
          {sourceQuery.isPending ? <Stack sx={{ alignItems: "center", py: `${tokens.spacing[8]}px` }}><CircularProgress size={24} /></Stack> : sourceQuery.isError ? (
            <Stack sx={{ alignItems: "flex-start", gap: `${tokens.spacing[3]}px` }}><Alert severity="error">{t("content.collections.organizer.articlesLoadError")}</Alert><Button onClick={() => void sourceQuery.refetch()}>{t("common.retry")}</Button></Stack>
          ) : blockedPrivate.length > 0 ? <Typography variant="caption" color="text.secondary">{t("content.collections.organizer.blockedPrivateCount", { count: blockedPrivate.length })}</Typography> : null}
          {!sourceQuery.isPending && !sourceQuery.isError && (candidates.length ? <List aria-label={t("content.collections.organizer.candidatesListAriaLabel")} sx={{ p: 0, maxHeight: { md: "62vh" }, overflowY: "auto", border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px` }}>
            {candidates.map((article, index) => <ListItem key={article.id} divider={index < candidates.length - 1} secondaryAction={<Button size="small" disabled={busy || orderDirty} onClick={() => void addArticle(article)}>{t("content.collections.organizer.addButton")}</Button>}>
              <ListItemText primary={article.title} secondary={article.author} />
            </ListItem>)}
          </List> : <EmptyState compact title={query ? t("content.collections.organizer.emptyMatching") : t("content.collections.organizer.emptyAvailable")} />)}
          {orderDirty && <Typography variant="caption" color="text.secondary">{t("content.collections.organizer.saveOrderBeforeEditHint")}</Typography>}
        </Stack>
      </Box>
    </Stack>
  </Drawer>;
}
