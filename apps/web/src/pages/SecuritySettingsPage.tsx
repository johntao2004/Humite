// 组合用户安全设置入口，不把前端可见开关当作权限授权。
// Composes user-security controls without treating visible UI switches as authorization.
import { SessionPolicySettings } from "./SessionPolicySettings";
import { PasswordPolicySettings } from "./PasswordPolicySettings";
import { VaultPolicySettings } from "./VaultPolicySettings";
import { LoginTwoFactorPolicySettings } from "./LoginTwoFactorPolicySettings";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { usePermissions } from "../auth/permissions";
import { AutoSaveError, AutoSaveStatus, type AutoSaveState } from "../hooks/useAutoSaveForm";
import { useI18n } from "../i18n/I18nContext";
import { Alert } from "../ui/feedback";
import { Stack, Typography } from "../ui/primitives";
import { Switch } from "../ui/forms";
import { Skeleton } from "../ui/antd";
import "./settings-page.css";

type SecuritySaveError =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function SecuritySettingsPage() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const canEdit = can("settings.security.edit");
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["security-settings"], queryFn: api.securitySettings });
  const [saveState, setSaveState] = useState<AutoSaveState>("idle");
  const [error, setError] = useState<SecuritySaveError>(null);
  if (query.isPending) return <Skeleton active />;
  if (query.isError) return <Alert severity="error">{t("settings.security.loadError")}</Alert>;
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t("settings.security.saveError");
  return (
    <Stack className="bk-settings-stack">
      <Stack className="bk-settings-card" spacing={2}>
        <Stack direction="row" data-testid="registration-policy-header" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2, minWidth: 0 }}>
          <Typography component="h3" variant="h5" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{t("settings.security.registration.title")}</Typography>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexShrink: 0 }}>
            <AutoSaveStatus state={saveState} />
            <Switch
              checked={query.data.registrationEnabled}
              disabled={saveState === "saving" || !canEdit}
              slotProps={{ input: { "aria-label": t("settings.security.registration.ariaLabel") } }}
              onChange={async (_, enabled) => {
                setSaveState("saving");
                setError(null);
                try {
                  const result = await api.updateSecuritySettings(enabled);
                  client.setQueryData(["security-settings"], result);
                  await client.invalidateQueries({ queryKey: ["registration-status"] });
                  setSaveState("saved");
                } catch (reason) {
                  setSaveState("idle");
                  setError(
                    reason instanceof Error && reason.message
                      ? { kind: "raw", message: reason.message }
                      : { kind: "fallback" },
                  );
                }
              }}
            />
          </Stack>
        </Stack>
        <Typography color="text.secondary">{t("settings.security.registration.description")}</Typography>
        <AutoSaveError error={errorMessage} />
      </Stack>
      <SessionPolicySettings />
      <VaultPolicySettings />
      <LoginTwoFactorPolicySettings />
      <PasswordPolicySettings />
      {!canEdit && <Typography color="text.secondary">{t("settings.security.ownerOnlyNotice")}</Typography>}
    </Stack>
  );
}
