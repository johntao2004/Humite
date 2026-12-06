import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { vaultAccessApi } from "../features/vault/access-api";
import { useAuth } from "../auth/AuthContext";
import { usePermissions } from "../auth/permissions";
import { AutoSaveError, AutoSaveStatus, type AutoSaveState } from "../hooks/useAutoSaveForm";
import { useI18n } from "../i18n/I18nContext";
import { Alert } from "../ui/feedback";
import { Stack, Typography } from "../ui/primitives";
import { Switch } from "../ui/forms";
import { Skeleton } from "../ui/antd";
import { publishVaultPolicyChange, vaultNavigationStatusKey } from "../features/vault/use-vault-navigation-status";
import "./settings-page.css";

type VaultSaveError =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

export function VaultPolicySettings() {
  const { t } = useI18n();
  const { user } = useAuth();
  const { can } = usePermissions();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["vault-policy"], queryFn: vaultAccessApi.policy });
  const [saveState, setSaveState] = useState<AutoSaveState>("idle");
  const [error, setError] = useState<VaultSaveError>(null);
  if (query.isPending) return <Skeleton active />;
  if (query.isError) return <Alert severity="error">{t("settings.security.vault.loadError")}</Alert>;
  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t("settings.security.vault.saveError");
  return (
    <Stack className="bk-settings-card" spacing={2}>
      <Stack direction="row" data-testid="vault-policy-header" sx={{ alignItems: "center", justifyContent: "space-between", gap: 2, minWidth: 0 }}>
        <Typography component="h3" variant="h5" sx={{ minWidth: 0, overflowWrap: "anywhere" }}>{t("settings.security.vault.title")}</Typography>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexShrink: 0 }}>
          <AutoSaveStatus state={saveState} />
          <Switch
            checked={query.data.enabled}
            disabled={saveState === "saving" || !can("settings.security.edit") || (!query.data.configured && !query.data.enabled)}
            slotProps={{ input: { "aria-label": t("settings.security.vault.ariaLabel") } }}
            onChange={async (_, enabled) => {
              setSaveState("saving");
              setError(null);
              try {
                const saved = await vaultAccessApi.savePolicy(enabled, query.data.revision);
                client.setQueryData(["vault-policy"], saved);
                if (user?.id) {
                  const navKey = vaultNavigationStatusKey(user.id);
                  await client.cancelQueries({ queryKey: navKey });
                  publishVaultPolicyChange(saved.enabled, user.id, client);
                }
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
      <Typography color="text.secondary">{t("settings.security.vault.description")}</Typography>
      {!query.data.configured && <Alert severity="warning">{t("settings.security.vault.unconfiguredWarning")}</Alert>}
      <AutoSaveError error={errorMessage} />
    </Stack>
  );
}
