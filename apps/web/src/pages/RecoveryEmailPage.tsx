// 绑定找回邮箱前要求当前密码，并提示用户完成邮件验证。
// Requires the current password before binding a recovery address and prompts for email verification.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { Stack, Typography } from "../ui/primitives";
import { Form, Input } from "../ui/antd";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { FormActions } from "../components/PageHeader";

type RecoveryEmailError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

export function RecoveryEmailPage() {
  const { t } = useI18n();
  const query = useQuery({ queryKey: ["recovery-email"], queryFn: api.recoveryEmail });
  const [form] = Form.useForm<{ email: string; password: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RecoveryEmailError>(null);
  const [sent, setSent] = useState(false);
  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);

  const submit = async (values: { email: string; password: string }) => {
    setBusy(true);
    setError(null);
    setSent(false);
    try {
      await api.bindRecoveryEmail(values.email ?? "", values.password ?? "");
      form.setFieldValue("password", "");
      setSent(true);
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.recoveryEmail.sendFailed" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack component="section" aria-label={t("auth.recoveryEmail.title")} className="bk-form-section" spacing={2}>
      <Typography component="h2" variant="h4">{t("auth.recoveryEmail.title")}</Typography>
      <Typography color="text.secondary">{t("auth.recoveryEmail.description")}</Typography>
      <Typography>
        {query.isPending
          ? t("auth.recoveryEmail.loading")
          : query.data?.email
            ? t("auth.recoveryEmail.verifiedStatus", { email: query.data.email })
            : t("auth.recoveryEmail.unboundStatus")}
      </Typography>
      {query.isError && <Alert severity="error">{t("auth.recoveryEmail.loadError")}</Alert>}
      <Form
        form={form}
        layout="vertical"
        initialValues={{ email: "", password: "" }}
        onFinish={(values) => void submit(values)}
      >
        <Form.Item name="email" label={t("auth.recoveryEmail.emailLabel")} required>
          <Input type="email" disabled={busy} />
        </Form.Item>
        <Form.Item name="password" label={t("auth.recoveryEmail.currentPassword")} required>
          <Input.Password autoComplete="current-password" disabled={busy} />
        </Form.Item>
        <FormActions>
          <Button variant="contained" type="submit" disabled={busy} sx={{ width: { xs: "100%", sm: "auto" } }}>
            {t("auth.recoveryEmail.submit")}
          </Button>
        </FormActions>
      </Form>
      {sent && <Alert severity="success">{t("auth.recoveryEmail.sentSuccess")}</Alert>}
      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
    </Stack>
  );
}
