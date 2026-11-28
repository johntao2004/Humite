// 撤销会话的确认界面说明保存窗口，确认后由服务器标记目标会话。
// Session-revocation confirmation explains the save window before the server marks target sessions.
import { useEffect, useState } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Dialog, DialogActions, DialogContent, DialogTitle } from "../ui/overlays";
import { Typography } from "../ui/primitives";

type RevokeErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function RevokeSessionsDialog({
  target,
  onClose,
  onRevoked,
}: {
  target: { id: string; displayName: string } | null;
  onClose: () => void;
  onRevoked: () => void;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RevokeErrorState>(null);

  useEffect(() => {
    setError(null);
  }, [target]);

  const errorMessage =
    error === null ? "" : error.kind === "raw" ? error.message : t("settings.sessions.revokeDialog.failed");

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
      <DialogTitle>{t("settings.sessions.revokeDialog.title")}</DialogTitle>
      <DialogContent>
        <Typography>
          {t("settings.sessions.revokeDialog.confirmMessage", { name: target?.displayName ?? "" })}
        </Typography>
        {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="contained"
          disabled={busy}
          onClick={async () => {
            if (!target) return;
            setBusy(true);
            setError(null);
            try {
              await api.revokeUserSessions(target.id);
              onRevoked();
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
          {busy ? t("settings.sessions.revokeDialog.submitting") : t("settings.sessions.revokeDialog.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
