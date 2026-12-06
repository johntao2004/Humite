// 站点所有者配置 SMTP 并自动保存；已保存密码不会从设置读取响应回填，自动保存完成后再允许发送测试邮件。
// Owner SMTP configuration auto-saves without refilling saved passwords; test mail unlocks once auto-save settles.
import { useMemo, useState, type ChangeEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type MailSettings } from "../api/client";
import { usePermissions } from "../auth/permissions";
import { AutoSaveError, useAutoSaveForm } from "../hooks/useAutoSaveForm";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import { FormControl, InputLabel, MenuItem, Stack, Typography } from "../ui/primitives";
import { TextField, Switch, Select } from "../ui/forms";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Form, Input, Skeleton } from "../ui/antd";
import { SectionHeader } from "../components/PageHeader";
import "./settings-page.css";

interface MailFormDraft {
  settings: MailSettings;
  portText: string;
}

type MailTestErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

function validateMailSettings(
  form: MailSettings,
  portText: string,
  t: I18nContextValue["t"],
): { valid: boolean; port: number; error: string } {
  const host = form.host.trim();
  if (!host || /[\s/@:]+/.test(host)) {
    return { valid: false, port: form.port, error: t("settings.mail.validation.invalidHost") };
  }
  const trimmedPort = portText.trim();
  const port = Number(trimmedPort);
  if (!trimmedPort || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { valid: false, port: form.port, error: t("settings.mail.validation.invalidPort") };
  }
  if (form.security === "LOCAL" && !["localhost", "127.0.0.1"].includes(host)) {
    return { valid: false, port, error: t("settings.mail.validation.localOnlyHost") };
  }
  const sender = form.sender.trim();
  if (!sender || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(sender)) {
    return { valid: false, port, error: t("settings.mail.validation.invalidSender") };
  }
  const url = form.publicUrl.trim();
  if (!url) {
    return { valid: false, port, error: t("settings.mail.validation.publicUrlRequired") };
  }
  try {
    const parsed = new URL(url);
    const local = ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
    const validScheme = parsed.protocol === "https:" || (local && parsed.protocol === "http:");
    if (!validScheme || parsed.username || parsed.password || parsed.search || parsed.hash || (parsed.pathname !== "" && parsed.pathname !== "/")) {
      return { valid: false, port, error: t("settings.mail.validation.invalidPublicUrl") };
    }
  } catch {
    return { valid: false, port, error: t("settings.mail.validation.invalidPublicUrl") };
  }
  return { valid: true, port, error: "" };
}

export function MailSettingsPage() {
  const { t } = useI18n();
  const query = useQuery({ queryKey: ["mail-settings"], queryFn: api.mailSettings });
  if (query.isPending) return <Skeleton active />;
  if (query.isError || !query.data) {
    return (
      <Stack className="bk-settings-stack">
        <Stack className="bk-settings-card" spacing={2}>
          <Alert severity="error">{t("settings.mail.loadError")}</Alert>
          <Stack direction="row">
            <Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>
          </Stack>
        </Stack>
      </Stack>
    );
  }
  return <MailForm initial={query.data} />;
}

function MailForm({ initial }: { initial: MailSettings }) {
  const { t } = useI18n();
  const { can } = usePermissions();
  const client = useQueryClient();
  const canEdit = can("settings.mail.edit");
  const [recipient, setRecipient] = useState("");
  const [testing, setTesting] = useState(false);
  const [testSent, setTestSent] = useState(false);
  const [testError, setTestError] = useState<MailTestErrorState>(null);

  const initialDraft = useMemo<MailFormDraft>(
    () => ({ settings: initial, portText: String(initial.port) }),
    [initial],
  );

  const {
    form: draft,
    saveState,
    error: saveError,
    dirty,
    statusNode,
    update,
    handleBlur,
  } = useAutoSaveForm<MailFormDraft, MailSettings>({
    initial: initialDraft,
    canEdit,
    validate: (current) => validateMailSettings(current.settings, current.portText, t).error,
    save: (current) => {
      const check = validateMailSettings(current.settings, current.portText, t);
      return api.saveMailSettings({ ...current.settings, port: check.port });
    },
    mapSaved: (saved) => ({ settings: saved, portText: String(saved.port) }),
    onSaved: (saved) => client.setQueryData(["mail-settings"], saved),
    onEdit: () => {
      setTestSent(false);
      setTestError(null);
    },
    errorFallback: t("settings.mail.saveError"),
  });

  const { settings: form, portText } = draft;

  const applyChange = (patch: Partial<MailSettings>, nextPortText?: string, immediate = false) => {
    update((prev) => {
      const merged = { ...prev.settings, ...patch };
      const resolvedPortText = nextPortText ?? prev.portText;
      const check = validateMailSettings(merged, resolvedPortText, t);
      return {
        settings: check.valid ? { ...merged, port: check.port } : merged,
        portText: resolvedPortText,
      };
    }, { immediate });
  };

  const sendTest = async () => {
    setTesting(true);
    setTestError(null);
    setTestSent(false);
    try {
      await api.testMail(recipient);
      setTestSent(true);
    } catch (reason) {
      setTestError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "fallback" },
      );
    } finally {
      setTesting(false);
    }
  };

  const testErrorText =
    testError === null
      ? ""
      : testError.kind === "raw"
        ? testError.message
        : t("settings.mail.testFailed");
  const displayError = saveError || testErrorText;

  return (
    <Stack className="bk-settings-stack">
      <Stack className="bk-settings-card" spacing={2}>
        <SectionHeader title={t("settings.mail.title")} action={statusNode} />
        <Typography color="text.secondary">{t("settings.mail.description")}</Typography>
        <div className="bk-settings-toggle-list">
          <div className="bk-settings-toggle-row">
            <Typography sx={{ minWidth: 0 }}>{t("settings.mail.enableLabel")}</Typography>
            <Switch
              disabled={!canEdit}
              checked={form.enabled}
              sx={{ flexShrink: 0 }}
              onChange={(_, v) => applyChange({ enabled: v }, undefined, true)}
              slotProps={{ input: { "aria-label": t("settings.mail.enableLabel") } }}
            />
          </div>
        </div>
        <div className="bk-settings-field-grid">
          <TextField
            disabled={!canEdit}
            label={t("settings.mail.hostLabel")}
            required
            value={form.host}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({ host: e.target.value })}
            onBlur={handleBlur}
          />
          <TextField
            disabled={!canEdit}
            label={t("settings.mail.portLabel")}
            required
            type="number"
            value={portText}
            slotProps={{ htmlInput: { min: 1, max: 65535 } }}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({}, e.target.value)}
            onBlur={handleBlur}
          />
          <FormControl fullWidth>
            <InputLabel id="mail-security-label">{t("settings.mail.securityLabel")}</InputLabel>
            <Select
              labelId="mail-security-label"
              disabled={!canEdit}
              label={t("settings.mail.securityLabel")}
              value={form.security}
              onChange={(e: { target: { value: string } }) => applyChange({ security: e.target.value }, undefined, true)}
            >
              <MenuItem value="STARTTLS">{t("settings.mail.securityOptions.starttls")}</MenuItem>
              <MenuItem value="TLS">{t("settings.mail.securityOptions.tls")}</MenuItem>
              <MenuItem value="LOCAL">{t("settings.mail.securityOptions.local")}</MenuItem>
            </Select>
          </FormControl>
          <TextField
            disabled={!canEdit}
            label={t("settings.mail.usernameLabel")}
            autoComplete="off"
            value={form.username}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({ username: e.target.value })}
            onBlur={handleBlur}
          />
          <TextField
            className="bk-settings-field-full"
            disabled={!canEdit}
            label={t("settings.mail.passwordLabel")}
            type="password"
            autoComplete="new-password"
            helperText={form.passwordConfigured ? t("settings.mail.passwordHelperConfigured") : t("settings.mail.passwordHelperEmpty")}
            value={form.password}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({ password: e.target.value })}
            onBlur={handleBlur}
          />
          <TextField
            disabled={!canEdit}
            label={t("settings.mail.senderLabel")}
            type="email"
            required
            value={form.sender}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({ sender: e.target.value })}
            onBlur={handleBlur}
          />
          <TextField
            disabled={!canEdit}
            label={t("settings.mail.publicUrlLabel")}
            type="url"
            required
            helperText={t("settings.mail.publicUrlHelper")}
            value={form.publicUrl}
            onChange={(e: ChangeEvent<HTMLInputElement>) => applyChange({ publicUrl: e.target.value })}
            onBlur={handleBlur}
          />
        </div>
      </Stack>

      <Form
        layout="vertical"
        className="bk-settings-card"
        onFinish={() => void sendTest()}
        style={{ display: "flex", flexDirection: "column", gap: 16 }}
      >
        <SectionHeader
          title={t("settings.mail.testSectionTitle")}
          action={<Button type="submit" disabled={testing || dirty || saveState === "saving" || !form.enabled || Boolean(saveError) || !canEdit}>{testing ? t("settings.mail.testSendingButton") : t("settings.mail.testSendButton")}</Button>}
        />
        <Form.Item label={t("settings.mail.testRecipientLabel")} htmlFor="mail-test-recipient" required style={{ marginBottom: 0 }}>
          <Input
            id="mail-test-recipient"
            disabled={testing || !canEdit}
            type="email"
            required
            value={recipient}
            onChange={(e) => setRecipient(e.target.value)}
          />
        </Form.Item>
        {dirty && <Typography color="text.secondary">{t("settings.mail.testDirtyHint")}</Typography>}
      </Form>

      <AutoSaveError error={displayError} />
      {testSent && <Alert severity="success">{t("settings.mail.testSent")}</Alert>}
    </Stack>
  );
}