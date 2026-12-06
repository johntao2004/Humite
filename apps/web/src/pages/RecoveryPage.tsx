// 从恢复链接或 2FA 验证完成找回：支持邮件重置与无邮箱场景的 2FA 密码重置。
// Handles recovery-link verification/reset and email-less 2FA password reset.
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api/client";
import { PasswordRequirements, usePasswordPolicy, passwordRequirements } from "../auth/password-policy";
import { AuthFrame } from "../components/AuthFrame";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { Tabs } from "../ui/antd";
import { Button } from "../ui/buttons";
import { Alert, Tooltip } from "../ui/feedback";
import { TextField } from "../ui/forms";
import { InfoOutlined } from "../ui/icons";
import { Stack, Typography } from "../ui/primitives";
import { OneTimeCodeInput, RecoveryCodeInput } from "../ui/VerificationDialog";

type RecoveryError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

type RecoveryMode = "email" | "twoFactor";

export function RecoveryPage() {
  const { locale, t } = useI18n();
  const policy = usePasswordPolicy();
  const location = useLocation();
  const params = new URLSearchParams(location.hash.slice(1));
  const token = params.get("bind") ?? params.get("reset") ?? "";
  const binding = params.has("bind");
  const requesting = location.pathname === "/forgot-password" && !params.has("bind") && !params.has("reset");

  const optionsQuery = useQuery({
    queryKey: ["recovery-options"],
    queryFn: api.recoveryOptions,
    enabled: requesting,
    staleTime: 0,
    retry: false,
  });

  const [mode, setMode] = useState<RecoveryMode>("email");
  const [modeTouched, setModeTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [submittedMode, setSubmittedMode] = useState<RecoveryMode | null>(null);
  const [error, setError] = useState<RecoveryError>(null);
  const submittingRef = useRef(false);
  const doneRef = useRef(false);

  useEffect(() => {
    doneRef.current = false;
    setDone(false);
    setSubmittedMode(null);
    setError(null);
    setCode("");
    setPassword("");
    setConfirm("");
  }, [location.pathname, location.hash]);

  useEffect(() => {
    if (requesting && !modeTouched && optionsQuery.data && !optionsQuery.data.mailEnabled) {
      setMode("twoFactor");
    }
  }, [requesting, modeTouched, optionsQuery.data]);

  const mailEnabled = optionsQuery.data ? optionsQuery.data.mailEnabled : true;
  const twoFactorConfigured = optionsQuery.data?.twoFactorConfigured ?? true;
  const effectiveMode: RecoveryMode = requesting && !mailEnabled ? "twoFactor" : mode;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || submittingRef.current || doneRef.current) return;
    setError(null);
    const isTwoFactorReset = requesting && effectiveMode === "twoFactor";
    const isPasswordReset = isTwoFactorReset || (!requesting && !binding);

    if (isTwoFactorReset) {
      if (!twoFactorConfigured) return;
      if (!username.trim()) {
        setError({ kind: "key", key: "auth.recovery.usernameRequired" });
        return;
      }
      if (!useRecoveryCode && !/^\d{6}$/.test(code)) {
        setError({ kind: "key", key: "auth.recovery.otpRequired" });
        return;
      }
      if (useRecoveryCode && !/^[0-9A-F]{32}$/.test(code)) {
        setError({ kind: "key", key: "auth.recovery.recoveryCodeRequired" });
        return;
      }
    }

    if (isPasswordReset && password !== confirm) {
      setError({ kind: "key", key: "auth.recovery.passwordMismatch" });
      return;
    }
    if (isPasswordReset && (!policy.data || policy.isError || passwordRequirements(policy.data, password, locale).some(rule => !rule.met))) {
      setError({ kind: "key", key: "auth.recovery.passwordRequirementsNotMet" });
      return;
    }

    submittingRef.current = true;
    setSubmittedMode(effectiveMode);
    setBusy(true);
    try {
      if (isTwoFactorReset) {
        await api.resetPasswordWithTwoFactor({
          username: username.trim(),
          code,
          recovery: useRecoveryCode,
          newPassword: password,
        });
      } else if (requesting) {
        await api.requestPasswordReset(email);
      } else if (binding) {
        await api.verifyRecoveryEmail(token);
      } else {
        await api.resetPassword(token, password);
      }
      doneRef.current = true;
      setDone(true);
      setError(null);
      setPassword("");
      setConfirm("");
      setCode("");
    } catch (reason) {
      if (isTwoFactorReset) setCode("");
      if (!doneRef.current) {
        setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.recovery.failed" });
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  };

  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);

  const title = requesting ? t("auth.recovery.forgotTitle") : binding ? t("auth.recovery.verifyEmailTitle") : t("auth.recovery.resetTitle");
  const completedMode = submittedMode ?? effectiveMode;
  const successMessage = requesting
    ? (completedMode === "twoFactor" ? t("auth.recovery.resetSuccess") : t("auth.recovery.requestSuccess"))
    : binding
      ? t("auth.recovery.verifyEmailSuccess")
      : t("auth.recovery.resetSuccess");
  const submitLabel = busy
    ? t("auth.recovery.submitting")
    : requesting
      ? (effectiveMode === "twoFactor" ? t("auth.recovery.resetSubmit") : t("auth.recovery.requestSubmit"))
      : binding
        ? t("auth.recovery.verifyEmailSubmit")
        : t("auth.recovery.resetSubmit");

  const showSubmit = !done && (!requesting || effectiveMode === "email" || twoFactorConfigured);

  return (
    <AuthFrame title={title}>
      <Stack component="form" noValidate={!(requesting && effectiveMode === "email")} spacing={2} onSubmit={submit}>
        {done ? (
          <Alert severity="success">{successMessage}</Alert>
        ) : (
          <>
            {requesting ? (
              <>
                {mailEnabled && (
                  <Tabs
                    activeKey={effectiveMode}
                    onChange={(nextKey) => {
                      if (busy) return;
                      setModeTouched(true);
                      setMode(nextKey as RecoveryMode);
                      setError(null);
                      setCode("");
                    }}
                    items={[
                      { key: "email", label: t("auth.recovery.emailTab"), disabled: busy },
                      { key: "twoFactor", label: t("auth.recovery.twoFactorTab"), disabled: busy },
                    ]}
                  />
                )}

                {effectiveMode === "email" ? (
                  <TextField label={t("auth.recovery.emailLabel")} type="email" required value={email} onChange={(e: ChangeEvent<HTMLInputElement>) => setEmail(e.target.value)} />
                ) : !twoFactorConfigured ? (
                  <Alert severity="warning">{t("auth.recovery.twoFactorNotConfigured")}</Alert>
                ) : (
                  <>
                    {mailEnabled && (
                      <Typography color="text.secondary">{t("auth.recovery.twoFactorFallbackHint")}</Typography>
                    )}
                    <TextField
                      label={t("auth.recovery.usernameLabel")}
                      required
                      autoComplete="username"
                      slotProps={{ htmlInput: { maxLength: 80 } }}
                      value={username}
                      disabled={busy}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setUsername(e.target.value)}
                    />
                    <Stack spacing={1}>
                      <div className="bk-verification-field-header">
                        <span className="bk-verification-field-label">
                          <span className="bk-field-label">
                            {useRecoveryCode ? t("ui.verification.recoveryCodeLabel") : t("ui.verification.otpLabel")}
                          </span>
                          {!mailEnabled && (
                            <Tooltip title={t("auth.recovery.mailDisabledInfo")} trigger={["hover", "focus", "click"]}>
                              <button
                                type="button"
                                className="bk-field-hint-trigger"
                                aria-label={t("auth.recovery.mailDisabledInfo")}
                              >
                                <InfoOutlined fontSize="small" />
                              </button>
                            </Tooltip>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="text"
                          size="small"
                          className="bk-verification-mode-toggle"
                          disabled={busy}
                          onClick={() => {
                            setUseRecoveryCode((value) => !value);
                            setCode("");
                            setError(null);
                          }}
                        >
                          {useRecoveryCode ? t("auth.recovery.useOtpButton") : t("auth.recovery.useRecoveryButton")}
                        </Button>
                      </div>
                      {useRecoveryCode ? (
                        <RecoveryCodeInput value={code} onInput={setCode} disabled={busy} invalid={Boolean(error)} autoFocus={false} />
                      ) : (
                        <OneTimeCodeInput value={code} onInput={setCode} disabled={busy} invalid={Boolean(error)} autoFocus={false} />
                      )}
                    </Stack>
                    <TextField
                      label={t("auth.recovery.newPassword")}
                      type="password"
                      required
                      autoComplete="new-password"
                      value={password}
                      disabled={busy}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)}
                    />
                    <PasswordRequirements policy={policy} value={password} />
                    <TextField
                      label={t("auth.recovery.confirmNewPassword")}
                      type="password"
                      required
                      autoComplete="new-password"
                      value={confirm}
                      disabled={busy}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => setConfirm(e.target.value)}
                    />
                  </>
                )}
              </>
            ) : !binding && (
              <>
                <TextField label={t("auth.recovery.newPassword")} type="password" required autoComplete="new-password" value={password} onChange={(e: ChangeEvent<HTMLInputElement>) => setPassword(e.target.value)} />
                <PasswordRequirements policy={policy} value={password} />
                <TextField label={t("auth.recovery.confirmNewPassword")} type="password" required autoComplete="new-password" value={confirm} onChange={(e: ChangeEvent<HTMLInputElement>) => setConfirm(e.target.value)} />
              </>
            )}
            {showSubmit && (
              <Button variant="contained" type="submit" disabled={busy || (!requesting && !token)} sx={{ width: { xs: "100%", sm: "auto" } }}>
                {submitLabel}
              </Button>
            )}
            {!requesting && !token && <Alert severity="error">{t("auth.recovery.invalidLink")}</Alert>}
          </>
        )}
        {!done && errorMessage && <Alert severity="error">{errorMessage}</Alert>}
        <Link to="/login">{t("auth.recovery.backToLogin")}</Link>
        {!requesting && <Link to="/forgot-password">{t("auth.recovery.reapplyReset")}</Link>}
      </Stack>
    </AuthFrame>
  );
}
