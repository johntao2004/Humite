// 创建或编辑书单的共享表单，将种类、可见性和版本交给对应 API。
// Shared create/edit booklist form delegates kind, visibility and revision to the corresponding API.
import { Form, Input, Select } from "@/ui/antd";
import { Alert } from "@/ui/feedback";
import { Button } from "@/ui/buttons";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "@/ui/overlays";
import { Stack, Typography } from "@/ui/primitives";
import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { BooklistDetail, BooklistVisibility } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";

type ErrorState = { kind: "raw"; message: string } | { kind: "fallback" } | null;

interface BooklistFormValues {
  title: string;
  description: string;
  visibility: BooklistVisibility;
}

export function BooklistFormDialog({ open, initial, onClose, onSaved, onDeleted }: {
  open: boolean;
  initial?: BooklistDetail | null;
  onClose: () => void;
  onSaved: (booklist: BooklistDetail, message: string) => void;
  onDeleted?: (message: string) => void;
}) {
  const { t } = useI18n();
  const [form] = Form.useForm<BooklistFormValues>();
  const [title, setTitle] = useState("");
  const [visibility, setVisibility] = useState<BooklistVisibility>("PRIVATE");
  const [busy, setBusy] = useState(false);
  const [errorState, setErrorState] = useState<ErrorState>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    const nextTitle = initial?.title ?? "";
    const nextVisibility = initial?.visibility ?? "PRIVATE";
    form.setFieldsValue({
      title: nextTitle,
      description: initial?.description ?? "",
      visibility: nextVisibility,
    });
    setTitle(nextTitle);
    setVisibility(nextVisibility);
    setErrorState(null);
    setConfirmDelete(false);
  }, [form, initial, open]);

  const error = errorState?.kind === "raw"
    ? errorState.message
    : errorState?.kind === "fallback"
      ? t("catalog.booklists.form.actionFailed")
      : "";

  const save = async (values: BooklistFormValues) => {
    const nextTitle = values.title ?? "";
    if (!nextTitle.trim()) return;
    setBusy(true);
    setErrorState(null);
    try {
      const result = initial
        ? await api.updateBooklist(initial.id, { title: nextTitle, description: values.description ?? "", visibility: values.visibility, revision: initial.revision })
        : await api.createBooklist({ title: nextTitle, description: values.description ?? "", kind: "PERSONAL", visibility: values.visibility });
      onSaved(result, initial ? t("catalog.booklists.form.updatedNotice") : t("catalog.booklists.form.createdNotice"));
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!initial || !onDeleted) return;
    setBusy(true);
    setErrorState(null);
    try {
      await api.deleteBooklist(initial.id, initial.revision);
      onDeleted(t("catalog.booklists.form.deletedNotice"));
    } catch (reason) {
      setErrorState(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "fallback" });
      setConfirmDelete(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open={open && !confirmDelete} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
        <DialogTitle>{initial ? t("catalog.booklists.form.editTitle") : t("catalog.booklists.form.createTitle")}</DialogTitle>
        <DialogContent>
          <Form
            form={form}
            layout="vertical"
            initialValues={{ title: "", description: "", visibility: "PRIVATE" }}
            onFinish={(values) => void save(values)}
          >
            <Stack sx={{ gap: `${tokens.spacing[2]}px`, pt: `${tokens.spacing[2]}px` }}>
              {error ? <Alert severity="error">{error}</Alert> : null}
              <Form.Item name="title" label={t("catalog.booklists.form.nameLabel")}>
                <Input autoFocus maxLength={240} onChange={(e) => setTitle(e.target.value)} />
              </Form.Item>
              <Form.Item name="description" label={t("catalog.booklists.form.descriptionLabel")}>
                <Input.TextArea rows={4} maxLength={4000} />
              </Form.Item>
              <Form.Item name="visibility" label={t("catalog.booklists.form.visibilityLabel")}>
                <Select
                  aria-label={t("catalog.booklists.form.visibilityLabel")}
                  onChange={(value) => setVisibility(value as BooklistVisibility)}
                  options={[
                    { value: "PRIVATE", label: t("catalog.booklists.visibility.PRIVATE") },
                    { value: "MEMBERS", label: t("catalog.booklists.visibility.MEMBERS") },
                    { value: "PUBLIC", label: t("catalog.booklists.visibility.PUBLIC_FORM") },
                  ]}
                />
              </Form.Item>
              {visibility === "PUBLIC" ? <Alert severity="info">{t("catalog.booklists.form.publicAlert")}</Alert> : null}
            </Stack>
          </Form>
        </DialogContent>
        <DialogActions>
          {initial && onDeleted ? <Button color="error" disabled={busy} onClick={() => setConfirmDelete(true)} sx={{ mr: "auto" }}>{t("catalog.booklists.form.deleteButton")}</Button> : null}
          <Button onClick={onClose} disabled={busy}>{t("common.cancel")}</Button>
          <Button variant="contained" onClick={() => form.submit()} disabled={!title.trim() || busy}>{initial ? t("common.save") : t("catalog.booklists.form.submitCreate")}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={open && confirmDelete} onClose={busy ? undefined : () => setConfirmDelete(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t("catalog.booklists.form.deleteConfirmTitle", { title: initial?.title ?? "" })}</DialogTitle>
        <DialogContent>
          {error ? <Alert severity="error" sx={{ mb: `${tokens.spacing[4]}px` }}>{error}</Alert> : null}
          <Typography>{t("catalog.booklists.form.deleteConfirmBody")}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDelete(false)} disabled={busy}>{t("common.cancel")}</Button>
          <Button color="error" variant="contained" onClick={() => void remove()} disabled={busy}>{t("catalog.booklists.form.deleteButton")}</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
