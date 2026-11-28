// 先检查是否开放注册，再展示共享密码规则；提交是否允许以服务端策略为准。
// Checks signup availability and shows shared password rules; the server remains authoritative at submission.
import { PasswordRequirements, usePasswordPolicy, passwordRequirements } from "../auth/password-policy";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { api } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { AuthFrame } from "../components/AuthFrame";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { Alert } from "../ui/feedback";
import { Button } from "../ui/buttons";
import { Form, Input, Skeleton } from "../ui/antd";
import { Typography } from "../ui/primitives";

type RegisterError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

function RegisterForm() {
  const { locale, t } = useI18n();
  const passwordPolicy = usePasswordPolicy();
  const [formInstance] = Form.useForm();
  const [passwordValue, setPasswordValue] = useState("");
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RegisterError>(null);

  useEffect(() => {
    const errored = formInstance
      .getFieldsError()
      .filter((field) => field.errors.length > 0)
      .map((field) => field.name);
    if (errored.length > 0) {
      void formInstance.validateFields(errored).catch(() => undefined);
    }
  }, [locale, formInstance]);

  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);

  return (
    <Form
      form={formInstance}
      layout="vertical"
      autoComplete="off"
      noValidate
      onFinish={async (values: { username: string; displayName: string; password: string }) => {
        setBusy(true);
        setError(null);
        try {
          await api.register({
            username: values.username.trim(),
            displayName: values.displayName.trim(),
            password: values.password,
          });
          navigate("/login", { replace: true, state: { registered: true } });
        } catch (reason) {
          setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.register.failed" });
        } finally {
          setBusy(false);
        }
      }}
    >
      <Form.Item
        name="displayName"
        label={t("auth.register.nickname")}
        rules={[
          { required: true, whitespace: true, message: t("auth.register.nicknameRequired") },
          { max: 120, message: t("auth.register.nicknameMax") },
        ]}
      >
        <Input autoComplete="off" />
      </Form.Item>
      <Form.Item
        name="username"
        label={t("auth.register.username")}
        rules={[
          { required: true, message: t("auth.register.usernameRequired") },
          { pattern: /^[a-zA-Z0-9._-]{3,80}$/, message: t("auth.register.usernamePattern") },
        ]}
      >
        <Input autoComplete="off" />
      </Form.Item>
      <Form.Item
        name="password"
        label={t("auth.register.password")}
        rules={[
          { required: true, message: t("auth.register.passwordRequired") },
          {
            validator: (_, value) =>
              passwordPolicy.data &&
              !passwordPolicy.isError &&
              passwordRequirements(passwordPolicy.data, value || "", locale).every((r) => r.met)
                ? Promise.resolve()
                : Promise.reject(new Error(t("auth.register.passwordRequirementsNotMet"))),
          },
        ]}
      >
        <Input.Password onChange={(e) => setPasswordValue(e.target.value)} autoComplete="new-password" />
      </Form.Item>
      <PasswordRequirements policy={passwordPolicy} value={passwordValue} />
      <Form.Item
        name="confirmation"
        label={t("auth.register.confirmPassword")}
        dependencies={["password"]}
        rules={[
          { required: true, message: t("auth.register.confirmPasswordRequired") },
          ({ getFieldValue }) => ({
            validator(_, value) {
              return !value || getFieldValue("password") === value
                ? Promise.resolve()
                : Promise.reject(new Error(t("auth.register.passwordMismatch")));
            },
          }),
        ]}
      >
        <Input.Password autoComplete="new-password" />
      </Form.Item>
      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
      <Button type="submit" variant="contained" disabled={busy} sx={{ width: { xs: "100%", sm: "auto" } }}>
        {busy ? t("auth.register.submitting") : t("auth.register.submit")}
      </Button>
    </Form>
  );
}

export function RegisterPage() {
  const { t } = useI18n();
  const { user } = useAuth();
  const policy = useQuery({
    queryKey: ["registration-status"],
    queryFn: api.registrationStatus,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 5000,
  });

  if (user) return <Navigate to="/library" replace />;

  return (
    <AuthFrame title={t("auth.register.title")}>
      {policy.isPending ? (
        <Skeleton active />
      ) : policy.isError ? (
        <Alert severity="error">{t("auth.register.statusError")}</Alert>
      ) : !policy.data.registrationEnabled ? (
        <Alert severity="info">{t("auth.register.closed")}</Alert>
      ) : (
        <RegisterForm />
      )}
      <Typography sx={{ mt: 3 }}>
        <Link to="/login">{t("auth.register.backToLogin")}</Link>
      </Typography>
    </AuthFrame>
  );
}
