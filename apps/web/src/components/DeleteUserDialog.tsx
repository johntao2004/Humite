// 删除用户的确认界面说明影响范围，确认后从服务器永久移除账户及其个人数据。
// User-deletion confirmation explains impact before permanently removing the account and its personal data.
import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ManagedUser } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "../ui/overlays";
import { Stack, Typography } from "../ui/primitives";

type DeleteErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function DeleteUserDialog({
  target,
  onClose,
  onDeleted,
}: {
  target: ManagedUser | null;
  onClose: () => void;
  onDeleted: (deleted: ManagedUser) => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<DeleteErrorState>(null);

  useEffect(() => {
    setError(null);
  }, [target]);

  const errorMessage =
    error === null ? "" : error.kind === "raw" ? error.message : t("settings.users.deleteDialog.failed");

  return (
    <Dialog
      open={Boolean(target)}
      onClose={() => {
        if (!busy) {
          setError(null);
          onClose();
        }
      }}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>{t("settings.users.deleteDialog.title")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Typography>
            {t("settings.users.deleteDialog.confirmMessage", { name: target?.displayName ?? "" })}
          </Typography>
          {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="contained"
          color="error"
          disabled={busy}
          onClick={async () => {
            if (!target) return;
            setBusy(true);
            setError(null);
            try {
              await api.deleteUser(target.id);
              onDeleted(target);
              onClose();
            } catch (reason) {
              setError(
                reason instanceof Error && reason.message
                  ? { kind: "raw", message: reason.message }
                  : { kind: "fallback" },
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? t("settings.users.deleteDialog.submitting") : t("settings.users.deleteDialog.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
