// 临时密码与普通改密共用密码要求提示，完成后同步认证状态。
// Temporary-password and ordinary password changes share policy feedback and refresh auth state after success.
import { FormActions } from "../components/PageHeader";
import { Form, Input } from "@/ui/antd";
import { Alert } from "@/ui/feedback";
import { Button } from "@/ui/buttons";
import { PasswordRequirements, usePasswordPolicy, passwordRequirements } from "../auth/password-policy";
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { AuthFrame } from "../components/AuthFrame";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";

type ChangePasswordError =
  | { kind: "key"; key: MessageKey }
  | { kind: "policyRules"; password: string }
  | { kind: "raw"; message: string }
  | null;

interface ChangePasswordValues {
  currentPassword?: string;
  newPassword: string;
  confirmPassword: string;
}

export function ChangePasswordPage({ embedded = false }: { embedded?: boolean }) {
  const { locale, t } = useI18n();
  const policy = usePasswordPolicy();
  const { changePassword, user } = useAuth();
  const requiresCurrentPassword = !user?.mustChangePassword || !user.canChangePasswordWithoutCurrent;
  const navigate = useNavigate();
  const [formInstance] = Form.useForm<ChangePasswordValues>();
  const [newPassword, setNewPassword] = useState("");
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<ChangePasswordError>(null);
  const [loading, setLoading] = useState(false);

  const submit = async (values: ChangePasswordValues) => {
    const currentPassword = values.currentPassword ?? "";
    const nextPassword = values.newPassword ?? "";
    const confirmPassword = values.confirmPassword ?? "";
    setSuccess(false);
    if (requiresCurrentPassword && !currentPassword.trim()) return setError({ kind: "key", key: "auth.changePassword.currentPasswordRequired" });
    if (nextPassword !== confirmPassword) return setError({ kind: "key", key: "auth.changePassword.passwordMismatch" });
    if (!policy.data || policy.isError) return setError({ kind: "key", key: "auth.changePassword.loadPolicyFirst" });
    const missing = passwordRequirements(policy.data, nextPassword, locale).filter(rule => !rule.met);
    if (missing.length) return setError({ kind: "policyRules", password: nextPassword });
    setLoading(true);
    setError(null);
    try {
      await changePassword(requiresCurrentPassword ? { currentPassword, newPassword: nextPassword } : { newPassword: nextPassword });
      if (embedded) {
        formInstance.resetFields();
        setNewPassword("");
        setSuccess(true);
      } else {
        navigate(user?.mustChangePassword ? "/library" : "/profile", { replace: true });
      }
    } catch (reason) {
      setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.changePassword.failed" });
    } finally {
      setLoading(false);
    }
  };

  const errorMessage = !error
    ? ""
    : error.kind === "raw"
      ? error.message
      : error.kind === "key"
        ? t(error.key)
        : !policy.data || policy.isError
          ? t("auth.changePassword.loadPolicyFirst")
          : passwordRequirements(policy.data, error.password, locale)
              .filter(rule => !rule.met)
              .map(rule => rule.label)
              .join(t("auth.changePassword.listSeparator"));

  const submitLabel = loading
    ? t("common.saving")
    : user?.mustChangePassword
      ? t("auth.changePassword.submitAndEnter")
      : t("auth.changePassword.submit");

  const form = (
    <Form
      form={formInstance}
      layout="vertical"
      noValidate
      initialValues={{ currentPassword: "", newPassword: "", confirmPassword: "" }}
      onFinish={(values) => void submit(values)}
    >
      {requiresCurrentPassword && (
        <Form.Item
          name="currentPassword"
          label={user?.mustChangePassword ? t("auth.changePassword.currentTempPassword") : t("auth.changePassword.currentPassword")}
          required
        >
          <Input.Password autoComplete="current-password" autoFocus={!embedded} />
        </Form.Item>
      )}
      <Form.Item name="newPassword" label={t("auth.changePassword.newPassword")} required>
        <Input.Password autoComplete="new-password" autoFocus={!embedded && !requiresCurrentPassword} onChange={(e) => setNewPassword(e.target.value)} />
      </Form.Item>
      <PasswordRequirements policy={policy} value={newPassword} />
      <Form.Item name="confirmPassword" label={t("auth.changePassword.confirmNewPassword")} required style={{ marginTop: 16 }}>
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      {success && <Alert severity="success" sx={{ mb: 2 }}>{t("auth.changePassword.updated")}</Alert>}
      {errorMessage && <Alert severity="error" sx={{ mb: 2 }}>{errorMessage}</Alert>}
      {embedded ? (
        <FormActions>
          <Button type="submit" variant="contained" disabled={loading || !policy.data || policy.isError} sx={{ width: { xs: "100%", sm: "auto" } }}>
            {submitLabel}
          </Button>
        </FormActions>
      ) : (
        <Button type="submit" variant="contained" size="large" disabled={loading || !policy.data || policy.isError} sx={{ width: { xs: "100%", sm: "auto" } }}>
          {submitLabel}
        </Button>
      )}
    </Form>
  );
  if (embedded) return form;
  return <AuthFrame title={t("auth.changePassword.title")}>{form}</AuthFrame>;
}
