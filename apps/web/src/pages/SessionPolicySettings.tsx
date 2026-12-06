// 设置绝对会话时长并使用服务器返回值更新，客户端倒计时不替代服务端过期检查。
// Edits absolute session lifetime using server results; client countdowns do not replace server expiry checks.
import { type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import { usePermissions } from "../auth/permissions";
import { SectionHeader } from "../components/PageHeader";
import { AutoSaveError, useAutoSaveForm } from "../hooks/useAutoSaveForm";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import { TextField } from "../ui/forms";
import { Alert } from "../ui/feedback";
import { Skeleton } from "../ui/antd";
import { Stack } from "../ui/primitives";
import "./settings-page.css";

function validateSessionMinutes(
  raw: string,
  t: I18nContextValue["t"],
): { valid: boolean; value: number; error: string } {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (!trimmed || !Number.isInteger(parsed) || parsed < 5 || parsed > 43200) {
    return { valid: false, value: 0, error: t("settings.security.session.invalidMinutes") };
  }
  return { valid: true, value: parsed, error: "" };
}

export function SessionPolicySettings() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ["session-policy"], queryFn: api.sessionPolicy });
  if (query.isPending) return <Skeleton active />;
  if (query.isError || !query.data) return <Alert severity="error">{t("settings.security.session.loadError")}</Alert>;
  return <SessionPolicyForm initialMinutes={query.data.maxMinutes} canEdit={can("settings.security.edit")} onSaved={(result) => client.setQueryData(["session-policy"], result)} />;
}

function SessionPolicyForm({ initialMinutes, canEdit, onSaved }: {
  initialMinutes: number;
  canEdit: boolean;
  onSaved: (result: { maxMinutes: number }) => void;
}) {
  const { t } = useI18n();
  const { form: rawMinutes, error, statusNode, update, handleBlur } = useAutoSaveForm<string, { maxMinutes: number }>({
    initial: String(initialMinutes),
    canEdit,
    validate: (raw) => validateSessionMinutes(raw, t).error,
    save: (raw) => api.saveSessionPolicy(validateSessionMinutes(raw, t).value),
    mapSaved: (result) => String(result.maxMinutes),
    onSaved,
    errorFallback: t("settings.security.session.saveError"),
  });

  return (
    <Stack className="bk-settings-card" spacing={2}>
      <SectionHeader title={t("settings.security.session.title")} action={statusNode} />
      <TextField
        label={t("settings.security.session.maxMinutesLabel")}
        type="number"
        value={rawMinutes}
        disabled={!canEdit}
        error={Boolean(error)}
        onChange={(event: ChangeEvent<HTMLInputElement>) => update(event.target.value)}
        onBlur={handleBlur}
        helperText={t("settings.security.session.maxMinutesHelper")}
      />
      <AutoSaveError error={error} />
    </Stack>
  );
}