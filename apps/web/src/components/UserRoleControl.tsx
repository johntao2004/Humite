import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { usePermissions } from "../auth/permissions";
import { api, request } from "../api/client";
import { getDemoUsers } from "../data/demo";
import type { ManagedUser, UserRole } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Stack, Typography, MenuItem } from "../ui/primitives";
import { Select } from "../ui/forms";
import { Dialog, DialogTitle, DialogContent, DialogActions } from "../ui/overlays";

type RoleControlError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

export function UserRoleControl({ user }: { user: ManagedUser }) {
  const { locale, t } = useI18n();
  const { can } = usePermissions();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<UserRole>(user.role);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RoleControlError>(null);
  if (!can("roles.manage") || user.role === "OWNER") return null;
  const save = async () => {
    const requestLocale = locale;
    setBusy(true);
    setError(null);
    try {
      let result: ManagedUser;
      if (api.isDemo) {
        const updated = api.updateDemoUserRole?.(user.id, role) ?? (() => {
          const item = getDemoUsers(requestLocale).find((u) => u.id === user.id);
          if (!item) return null;
          return { ...item, role };
        })();
        if (!updated) {
          setError({ kind: "key", key: "settings.users.roleDialog.userNotFound" });
          return;
        }
        result = updated;
      } else {
        result = await request<ManagedUser>(`/users/${user.id}/role`, {
          method: "PATCH",
          body: JSON.stringify({ expectedRole: user.role, role }),
        });
      }
      if (getActiveLocale() === requestLocale) {
        client.setQueryData<ManagedUser[]>(["users", requestLocale], (old) => old?.map((u) => (u.id === result.id ? result : u)));
        client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] !== requestLocale });
      } else {
        client.removeQueries({ queryKey: ["users"], predicate: (item) => item.queryKey[1] === requestLocale });
        void client.invalidateQueries({ queryKey: ["users"] });
      }
      await client.invalidateQueries({ queryKey: ["active-sessions"] });
      setOpen(false);
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.users.roleDialog.failed" },
      );
    } finally {
      setBusy(false);
    }
  };
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t(error.key);
  return (
    <>
      <Button size="small" onClick={() => { setRole(user.role); setError(null); setOpen(true); }}>
        {t("settings.users.actions.changeRole")}
      </Button>
      <Dialog open={open} onClose={busy ? undefined : () => setOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>{t("settings.users.roleDialog.title")}</DialogTitle>
        <DialogContent>
          <Stack spacing={3}>
            <Typography>
              {t("settings.users.roleDialog.targetIdentity", {
                displayName: user.displayName,
                username: user.username,
              })}
            </Typography>
            <Select
              label={t("settings.users.roleDialog.roleLabel")}
              value={role}
              disabled={busy}
              onChange={(event) => setRole(event.target.value as UserRole)}
            >
              <MenuItem value="MEMBER">{t("profile.roles.MEMBER")}</MenuItem>
              <MenuItem value="ADMIN">{t("profile.roles.ADMIN")}</MenuItem>
            </Select>
            <Typography color="text.secondary">{t("settings.users.roleDialog.warning")}</Typography>
            {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button disabled={busy} onClick={() => setOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy || role === user.role} onClick={() => void save()}>
            {t("settings.users.roleDialog.confirm")}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
