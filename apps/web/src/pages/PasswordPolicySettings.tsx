// 编辑当前密码复杂度策略，规则变化不意味着重新验证所有已有密码。
// Edits current password complexity rules without implying revalidation of every existing password.
import { useMemo, type ChangeEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, type PasswordPolicy } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { MAX_PASSWORD_LENGTH, usePasswordPolicy } from "../auth/password-policy";
import { AutoSaveError, useAutoSaveForm } from "../hooks/useAutoSaveForm";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import { Stack, Typography } from "../ui/primitives";
import { TextField, Switch } from "../ui/forms";
import { SectionHeader } from "../components/PageHeader";
import "./settings-page.css";

interface PasswordPolicyDraft {
  policy: PasswordPolicy;
  minLengthText: string;
}

function validateMinLength(
  raw: string,
  t: I18nContextValue["t"],
): { valid: boolean; value: number; error: string } {
  const trimmed = raw.trim();
  const parsed = Number(trimmed);
  if (!trimmed || !Number.isInteger(parsed) || parsed < 8 || parsed > MAX_PASSWORD_LENGTH) {
    return {
      valid: false,
      value: 0,
      error: t("settings.security.password.invalidMinLength", { max: MAX_PASSWORD_LENGTH }),
    };
  }
  return { valid: true, value: parsed, error: "" };
}

export function PasswordPolicySettings() {
  const { t } = useI18n();
  const query = usePasswordPolicy();
  if (!query.data) {
    return (
      <Typography>
        {query.isError ? t("settings.security.password.loadError") : t("settings.security.password.loading")}
      </Typography>
    );
  }
  return <PolicyForm initial={query.data} />;
}

function PolicyForm({ initial }: { initial: PasswordPolicy }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const client = useQueryClient();
  const canEdit = user?.role === "OWNER";
  const initialDraft = useMemo<PasswordPolicyDraft>(
    () => ({ policy: initial, minLengthText: String(initial.minLength) }),
    [initial],
  );

  const { form: draft, error, statusNode, update, handleBlur } = useAutoSaveForm<PasswordPolicyDraft, PasswordPolicy>({
    initial: initialDraft,
    canEdit,
    validate: (current) => validateMinLength(current.minLengthText, t).error,
    save: (current) => {
      const check = validateMinLength(current.minLengthText, t);
      return api.savePasswordPolicy({ ...current.policy, minLength: check.value });
    },
    mapSaved: (result) => ({ policy: result, minLengthText: String(result.minLength) }),
    onSaved: (result) => client.setQueryData(["password-policy"], result),
    errorFallback: t("settings.security.password.saveError"),
  });

  const options = [
    ["requireUppercase", t("settings.security.password.requireUppercase")],
    ["requireLowercase", t("settings.security.password.requireLowercase")],
    ["requireDigit", t("settings.security.password.requireDigit")],
    ["requireSpecial", t("settings.security.password.requireSpecial")],
  ] as const;

  return (
    <Stack className="bk-settings-card" spacing={2}>
      <SectionHeader title={t("settings.security.password.title")} action={statusNode} />
      <Typography color="text.secondary">{t("settings.security.password.description")}</Typography>
      <TextField
        label={t("settings.security.password.minLengthLabel")}
        type="number"
        value={draft.minLengthText}
        disabled={!canEdit}
        error={Boolean(error)}
        helperText={t("settings.security.password.minLengthHelper", { max: MAX_PASSWORD_LENGTH })}
        onChange={(e: ChangeEvent<HTMLInputElement>) => {
          const nextRaw = e.target.value;
          update((prev) => {
            const check = validateMinLength(nextRaw, t);
            return {
              minLengthText: nextRaw,
              policy: check.valid ? { ...prev.policy, minLength: check.value } : prev.policy,
            };
          });
        }}
        onBlur={handleBlur}
      />
      <div className="bk-settings-toggle-list">
        {options.map(([key, label]) => (
          <div key={key} className="bk-settings-toggle-row">
            <Typography sx={{ minWidth: 0 }}>{label}</Typography>
            <Switch
              checked={draft.policy[key]}
              disabled={!canEdit}
              slotProps={{ input: { "aria-label": label } }}
              sx={{ flexShrink: 0 }}
              onChange={(_, v) =>
                update((prev) => ({
                  ...prev,
                  policy: { ...prev.policy, [key]: v },
                }), { immediate: true })
              }
            />
          </div>
        ))}
      </div>
      <AutoSaveError error={error} />
    </Stack>
  );
}