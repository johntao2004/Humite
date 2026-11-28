import { Form, Input, Select } from "@/ui/antd";
import { Alert } from "@/ui/feedback";
import { Button } from "@/ui/buttons";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@/ui/overlays";
import { Stack, Typography } from "@/ui/primitives";
import { useEffect, useState } from "react";
import {
  articleCollectionError,
  articleCollections,
  isArticleCollectionRevisionConflict,
  type ArticleCollectionDetail,
  type ArticleCollectionDraft,
  type ArticleCollectionVisibility,
} from "./api";
import { useI18n } from "../../i18n/I18nContext";
import { tokens } from "../../theme/tokens";

interface ArticleCollectionFormValues {
  title: string;
  description: string;
  visibility: ArticleCollectionVisibility;
}

export function ArticleCollectionFormDialog({ open, initial, hasPrivateArticles = false, onClose, onSaved, onDeleted, onConflictLatest }: {
  open: boolean;
  initial?: ArticleCollectionDetail | null;
  hasPrivateArticles?: boolean;
  onClose: () => void;
  onSaved: (collection: ArticleCollectionDetail, message: string) => void;
  onDeleted?: (message: string) => void;
  onConflictLatest?: (collection: ArticleCollectionDetail) => void;
}) {
  const { t } = useI18n();
  const [form] = Form.useForm<ArticleCollectionFormValues>();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [visibility, setVisibility] = useState<ArticleCollectionVisibility>("PRIVATE");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    const nextTitle = initial?.title ?? "";
    const nextDescription = initial?.description ?? "";
    const nextVisibility = initial?.visibility ?? "PRIVATE";
    form.setFieldsValue({
      title: nextTitle,
      description: nextDescription,
      visibility: nextVisibility,
    });
    setTitle(nextTitle);
    setDescription(nextDescription);
    setVisibility(nextVisibility);
    setRevision(initial?.revision ?? 0);
    setError("");
    setConfirmDelete(false);
  }, [form, open, initial?.id, initial?.title, initial?.description, initial?.visibility, initial?.revision]);

  const refreshConflict = async () => {
    if (!initial) return;
    const latest = await articleCollections.get(initial.id);
    setRevision(latest.revision);
    onConflictLatest?.(latest);
  };

  const save = async (values: ArticleCollectionFormValues) => {
    const cleanTitle = (values.title ?? "").trim();
    const nextDescription = values.description ?? "";
    const nextVisibility = values.visibility ?? "PRIVATE";
    if (!cleanTitle || cleanTitle.length > 240 || nextDescription.length > 4000 || (nextVisibility === "MEMBERS" && hasPrivateArticles)) return;
    setBusy(true);
    setError("");
    const draft: ArticleCollectionDraft = { title: cleanTitle, description: nextDescription.trim(), visibility: nextVisibility };
    try {
      const result = initial
        ? await articleCollections.update(initial.id, draft, revision)
        : await articleCollections.create(draft);
      onSaved(result, initial ? t("content.collections.form.savedUpdated") : t("content.collections.form.savedCreated"));
    } catch (reason) {
      if (isArticleCollectionRevisionConflict(reason)) {
        try {
          await refreshConflict();
          setError(t("content.collections.form.conflictUpdate"));
        } catch (refreshError) {
          setError(t("content.collections.form.conflictLoadError", {
            reason: articleCollectionError(reason),
            refreshError: articleCollectionError(refreshError),
          }));
        }
      } else {
        setError(articleCollectionError(reason, t("content.collections.form.saveFailed")));
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!initial || !onDeleted) return;
    setBusy(true);
    setError("");
    try {
      await articleCollections.remove(initial.id, revision);
      onDeleted(t("content.collections.form.deleted"));
    } catch (reason) {
      if (isArticleCollectionRevisionConflict(reason)) {
        try {
          await refreshConflict();
          setError(t("content.collections.form.conflictDelete"));
        } catch (refreshError) {
          setError(t("content.collections.form.conflictLoadError", {
            reason: articleCollectionError(reason),
            refreshError: articleCollectionError(refreshError),
          }));
        }
      } else {
        setError(articleCollectionError(reason, t("content.collections.form.deleteFailed")));
      }
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  const titleError = title.trim().length === 0 || title.trim().length > 240;
  const descriptionError = description.length > 4000;
  const lockedSharedVisibility = visibility === "MEMBERS" && hasPrivateArticles;

  return <>
    <Dialog open={open && !confirmDelete} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{initial ? t("content.collections.form.editTitle") : t("content.collections.form.createTitle")}</DialogTitle>
      <DialogContent>
        <Form
          form={form}
          layout="vertical"
          initialValues={{ title: "", description: "", visibility: "PRIVATE" }}
          onFinish={(values) => void save(values)}
        >
          <Stack sx={{ gap: `${tokens.spacing[2]}px`, pt: `${tokens.spacing[2]}px` }}>
            {error && <Alert severity="error">{error}</Alert>}
            <Form.Item name="title" label={t("content.collections.form.nameLabel")} extra={`${title.trim().length}/240`}>
              <Input autoFocus maxLength={240} onChange={(e) => setTitle(e.target.value)} />
            </Form.Item>
            <Form.Item name="description" label={t("content.collections.form.descriptionLabel")} extra={`${description.length}/4000`}>
              <Input.TextArea rows={4} maxLength={4000} onChange={(e) => setDescription(e.target.value)} />
            </Form.Item>
            <Form.Item name="visibility" label={t("content.collections.form.visibilityLabel")}>
              <Select
                aria-label={t("content.collections.form.visibilityLabel")}
                onChange={(value) => setVisibility(value as ArticleCollectionVisibility)}
                options={[
                  { value: "PRIVATE", label: t("content.collections.visibility.private") },
                  { value: "MEMBERS", label: t("content.collections.visibility.members") },
                ]}
              />
            </Form.Item>
            {visibility === "MEMBERS" && <Alert severity={lockedSharedVisibility ? "warning" : "info"}>{lockedSharedVisibility ? t("content.collections.form.sharedLockedWarning") : t("content.collections.form.sharedInfo")}</Alert>}
          </Stack>
        </Form>
      </DialogContent>
      <DialogActions>
        {initial && onDeleted && <Button color="error" disabled={busy} onClick={() => setConfirmDelete(true)} sx={{ mr: "auto" }}>{t("content.collections.form.deleteButton")}</Button>}
        <Button onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
        <Button variant="contained" onClick={() => form.submit()} disabled={busy || titleError || descriptionError || lockedSharedVisibility}>{initial ? t("content.collections.form.saveButton") : t("content.collections.form.createButton")}</Button>
      </DialogActions>
    </Dialog>

    <Dialog open={open && confirmDelete} onClose={busy ? undefined : () => setConfirmDelete(false)} fullWidth maxWidth="xs">
      <DialogTitle>{t("content.collections.form.deleteDialogTitle", { title: initial?.title ?? "" })}</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: `${tokens.spacing[4]}px` }}>{error}</Alert>}
        <Typography>{t("content.collections.form.deleteDialogWarning")}</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmDelete(false)} disabled={busy}>{t("common.cancel")}</Button>
        <Button color="error" variant="contained" onClick={() => void remove()} disabled={busy}>{t("content.collections.form.deleteButton")}</Button>
      </DialogActions>
    </Dialog>
  </>;
}
