import { Alert, CircularProgress } from "@/ui/feedback";
import { Button } from "@/ui/buttons";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@/ui/overlays";
import { List, ListItem, ListItemText, Stack, Typography } from "@/ui/primitives";
import { TextField } from "@/ui/forms";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useDeferredValue, useState, type ChangeEvent } from "react";
import { useAuth } from "../../auth/AuthContext";
import { usePermissions } from "../../auth/permissions";
import { toLocaleLower } from "../../i18n/format";
import { useI18n } from "../../i18n/I18nContext";
import type { AppLocale } from "../../i18n/types";
import { tokens } from "../../theme/tokens";
import { ArticleCollectionFormDialog } from "./ArticleCollectionFormDialog";
import {
  articleCollectionError,
  articleCollections,
  type ArticleCollectionDetail,
} from "./api";

export function AddToArticleCollectionDialog({ articleId, articleTitle, articleVisibility, open, onClose, onSaved }: {
  articleId: string;
  articleTitle: string;
  articleVisibility?: "PUBLIC" | "PRIVATE";
  open: boolean;
  onClose: () => void;
  onSaved?: (collection: ArticleCollectionDetail, message: string) => void;
}) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const enabled = open && Boolean(user) && can("articles.view") && can("articles.collections.edit");
  const collectionsQuery = useQuery({
    queryKey: ["article-collections", user?.id, "picker", locale],
    queryFn: () => articleCollections.list(),
    enabled,
  });
  const normalizedQuery = toLocaleLower(deferredQuery.trim(), locale);
  const collections = (collectionsQuery.data?.items ?? []).filter((item) => item.ownedByViewer && item.editable)
    .filter((item) => toLocaleLower(`${item.title} ${item.description}`, locale).includes(normalizedQuery));

  const refresh = async (collection: ArticleCollectionDetail, requestLocale: AppLocale) => {
    if (user) queryClient.setQueryData(["article-collection", collection.id, user.id, requestLocale], collection);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["article-collections"] }),
      queryClient.invalidateQueries({ queryKey: ["article-collection", collection.id] }),
      queryClient.invalidateQueries({ queryKey: ["articles"] }),
    ]);
  };

  const add = async (collectionId: string, title: string) => {
    const requestLocale = locale;
    setBusyId(collectionId);
    setError("");
    setNotice("");
    try {
      const latest = await articleCollections.get(collectionId);
      if (latest.articles.some((item) => item.id === articleId)) {
        setNotice(t("content.collections.addDialog.alreadyExists", { articleTitle, collectionTitle: title }));
        return;
      }
      if (latest.visibility === "MEMBERS" && articleVisibility === "PRIVATE") {
        setNotice(t("content.collections.addDialog.privateBlocked"));
        return;
      }
      const result = await articleCollections.addArticles(collectionId, [articleId], latest.revision);
      await refresh(result, requestLocale);
      onSaved?.(result, t("content.collections.addDialog.addedNotice", { articleTitle, collectionTitle: result.title }));
      onClose();
    } catch (reason) {
      setError(articleCollectionError(reason, t("content.collections.addDialog.addFailed")));
    } finally {
      setBusyId(null);
    }
  };

  const addCreated = async (collection: ArticleCollectionDetail) => {
    const requestLocale = locale;
    setCreateOpen(false);
    setBusyId(collection.id);
    setError("");
    try {
      const result = await articleCollections.addArticles(collection.id, [articleId], collection.revision);
      await refresh(result, requestLocale);
      onSaved?.(result, t("content.collections.addDialog.addedNotice", { articleTitle, collectionTitle: result.title }));
      onClose();
    } catch (reason) {
      await queryClient.invalidateQueries({ queryKey: ["article-collections"] });
      setError(t("content.collections.addDialog.createdPrivateFailedAdd", {
        articleTitle,
        reason: articleCollectionError(reason, t("content.collections.addDialog.retrySelect")),
      }));
    } finally {
      setBusyId(null);
    }
  };

  const close = () => {
    if (busyId) return;
    setError("");
    setNotice("");
    onClose();
  };

  return <>
    <Dialog open={open && !createOpen} onClose={close} fullWidth maxWidth="sm">
      <DialogTitle>{t("content.collections.addDialog.title", { title: articleTitle })}</DialogTitle>
      <DialogContent>
        <Stack sx={{ gap: `${tokens.spacing[4]}px` }}>
          {error && <Alert severity="error">{error}</Alert>}
          {notice && <Alert severity="info">{notice}</Alert>}
          <TextField label={t("content.collections.addDialog.searchLabel")} value={query} onChange={(event: ChangeEvent<HTMLInputElement>) => setQuery(event.target.value)} placeholder={t("content.collections.addDialog.searchPlaceholder")} />
          {collectionsQuery.isPending ? (
            <Stack sx={{ alignItems: "center", py: `${tokens.spacing[8]}px` }}><CircularProgress /></Stack>
          ) : collectionsQuery.isError ? (
            <Stack sx={{ gap: `${tokens.spacing[3]}px`, alignItems: "flex-start" }}>
              <Alert severity="error">{t("content.collections.addDialog.loadError")}</Alert>
              <Button onClick={() => void collectionsQuery.refetch()}>{t("common.retry")}</Button>
            </Stack>
          ) : collections.length ? (
            <List aria-label={t("content.collections.addDialog.listAriaLabel")} sx={{ p: 0, border: 1, borderColor: "divider", borderRadius: `${tokens.radius.lg}px`, overflow: "hidden" }}>
              {collections.map((collection, index) => {
                const blocked = articleVisibility === "PRIVATE" && collection.visibility === "MEMBERS";
                return <ListItem key={collection.id} divider={index < collections.length - 1} secondaryAction={
                  <Button size="small" disabled={Boolean(busyId) || blocked} onClick={() => void add(collection.id, collection.title)}>
                    {blocked ? t("content.collections.addDialog.blockedButton") : busyId === collection.id ? t("content.collections.addDialog.addingButton") : t("content.collections.addDialog.addButton")}
                  </Button>
                }>
                  <ListItemText primary={collection.title} secondary={<Stack component="span" direction="row" sx={{ alignItems: "center", flexWrap: "wrap", gap: `${tokens.spacing[2]}px`, mt: `${tokens.spacing[1]}px` }}>
                    <Typography component="span" variant="caption" color="text.secondary">{collection.visibility === "PRIVATE" ? t("content.collections.visibility.private") : t("content.collections.visibility.members")} · {t("content.collections.articleCount", { count: collection.articleCount })}</Typography>
                    {blocked && <Typography component="span" variant="caption" color="warning.main">{t("content.collections.addDialog.blockedSecondary")}</Typography>}
                  </Stack>} />
                </ListItem>;
              })}
            </List>
          ) : (
            <Typography color="text.secondary" sx={{ py: `${tokens.spacing[5]}px`, textAlign: "center" }}>{query ? t("content.collections.addDialog.emptyMatching") : t("content.collections.addDialog.emptyAvailable")}</Typography>
          )}
          <Button variant={collections.length ? "outlined" : "contained"} onClick={() => { setError(""); setCreateOpen(true); }}>{t("content.collections.addDialog.createPrivateButton")}</Button>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={close} disabled={Boolean(busyId)}>{t("common.close")}</Button></DialogActions>
    </Dialog>
    <ArticleCollectionFormDialog
      open={open && createOpen}
      onClose={() => setCreateOpen(false)}
      onSaved={(collection) => void addCreated(collection)}
    />
  </>;
}
