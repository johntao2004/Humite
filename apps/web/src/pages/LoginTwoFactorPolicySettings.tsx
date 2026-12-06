// 管理员登录二次验证开关配置卡片：仅站点所有者可写，管理员只读。
// Admin sign-in two-factor policy settings card: writable by OWNER only, read-only for ADMIN.
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiRequestError } from "../api/client";
import { usePermissions } from "../auth/permissions";
import { AutoSaveError, AutoSaveStatus, type AutoSaveState } from "../hooks/useAutoSaveForm";
import { useI18n } from "../i18n/I18nContext";
import { Skeleton } from "../ui/antd";
import { Alert } from "../ui/feedback";
import { Switch } from "../ui/forms";
import { Stack, Typography } from "../ui/primitives";
import "./settings-page.css";

type LoginTwoFactorSaveError =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function LoginTwoFactorPolicySettings() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["login-two-factor-policy"],
    queryFn: api.loginTwoFactorPolicy,
  });
  const [saveState, setSaveState] = useState<AutoSaveState>("idle");
  const [error, setError] = useState<LoginTwoFactorSaveError>(null);

  if (query.isPending) return <Skeleton active />;
  if (query.isError) return <Alert severity="error">{t("settings.security.loginTwoFactor.loadError")}</Alert>;

  const errorMessage = error === null
    ? ""
    : error.kind === "raw"
      ? error.message
      : t("settings.security.loginTwoFactor.saveError");

  return (
    <Stack className="bk-settings-card" spacing={2}>
      <Stack
        direction="row"
        data-testid="login-two-factor-policy-header"
        sx={{ alignItems: "center", justifyContent: "space-between", gap: 2, minWidth: 0 }}
      >
        <Typography component="h3" variant="h5" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>
          {t("settings.security.loginTwoFactor.title")}
        </Typography>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexShrink: 0 }}>
          <AutoSaveStatus state={saveState} />
          <Switch
            checked={query.data.enabled}
            disabled={saveState === "saving" || !can("settings.security.edit") || (!query.data.configured && !query.data.enabled)}
            slotProps={{ input: { "aria-label": t("settings.security.loginTwoFactor.ariaLabel") } }}
            onChange={async (_, enabled) => {
              setSaveState("saving");
              setError(null);
              try {
                const saved = await api.saveLoginTwoFactorPolicy(enabled, query.data.revision);
                client.setQueryData(["login-two-factor-policy"], saved);
                void client.invalidateQueries({ queryKey: ["account-two-factor-status"] });
                setSaveState("saved");
              } catch (reason) {
                setSaveState("idle");
                setError(
                  reason instanceof Error && reason.message
                    ? { kind: "raw", message: reason.message }
                    : { kind: "fallback" },
                );
                if (reason instanceof ApiRequestError && reason.status === 409) {
                  void client.invalidateQueries({ queryKey: ["login-two-factor-policy"] });
                }
              }
            }}
          />
        </Stack>
      </Stack>
      <Typography color="text.secondary">{t("settings.security.loginTwoFactor.description")}</Typography>
      {!query.data.configured && (
        <Alert severity="warning">{t("settings.security.loginTwoFactor.unconfiguredWarning")}</Alert>
      )}
      <AutoSaveError error={errorMessage} />
    </Stack>
  );
}
