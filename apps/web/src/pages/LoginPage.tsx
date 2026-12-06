// 先确认会话并保留尝试访问目标，支持密码直登与开启登录 2FA 后的二次验证或首次绑定。
// Confirms session state and preserves the attempted destination, supporting direct sign-in as well as 2FA challenge and step-up enrollment.
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useLocation } from "react-router-dom";
import { api, ApiRequestError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { setupStatusQueryOptions } from "../auth/setup-status";
import { AppLoading } from "../components/AppLoading";
import { AuthFrame } from "../components/AuthFrame";
import {
  isTwoFactorLoginChallenge,
  type LoginTwoFactorConfirmResponse,
  type TwoFactorEnrollment,
  type TwoFactorLoginChallenge,
} from "../domain/types";
import { BackupCodesPanel } from "../features/two-factor/BackupCodesPanel";
import { TotpEnrollmentForm } from "../features/two-factor/TotpEnrollmentForm";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { translate, type MessageKey } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { Form, Input, Skeleton } from "../ui/antd";
import { Button, IconButton } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { VisibilityOffOutlined, VisibilityOutlined } from "../ui/icons";
import { Stack, Typography } from "../ui/primitives";
import { OneTimeCodeInput, RecoveryCodeInput } from "../ui/VerificationDialog";
import { pageFailure } from "./HttpErrorPage";

type LoginError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

const PENDING_RESET_CODES = new Set([
  "TWO_FACTOR_LOGIN_REQUIRED",
  "TWO_FACTOR_LOGIN_EXPIRED",
  "LOGIN_CREDENTIAL_CHANGED",
  "AUTH_REQUIRED",
  "SESSION_EXPIRED",
]);

export function getLoginDefaults(isDemo: boolean, locale: AppLocale = getActiveLocale()) {
  return isDemo
    ? { username: "owner", password: "humite-demo", hint: translate(locale, "auth.login.demoHint") }
    : { username: "", password: "", hint: "" };
}

export function LoginPage() {
  const { login, verifyLoginTwoFactor, completeTwoFactorLogin, user, ready, sessionError, sessionErrorCause, retrySession } = useAuth();
  const { locale, t } = useI18n();
  const location = useLocation();
  const returnTo = (location.state as { from?: string } | null)?.from ?? "/library";
  const defaults = getLoginDefaults(api.isDemo, locale);
  const [loginForm] = Form.useForm<{ username: string; password: string }>();
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<LoginError>(null);
  const [loading, setLoading] = useState(false);

  const [challenge, setChallenge] = useState<TwoFactorLoginChallenge | null>(null);
  const [code, setCode] = useState("");
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [enrollment, setEnrollment] = useState<TwoFactorEnrollment | null>(null);
  const [enrollmentLoading, setEnrollmentLoading] = useState(false);
  const [confirmedBackup, setConfirmedBackup] = useState<LoginTwoFactorConfirmResponse | null>(null);
  const [backupSaved, setBackupSaved] = useState(false);

  const submittingRef = useRef(false);
  const mountedRef = useRef(true);
  const enrollmentSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      enrollmentSeqRef.current += 1;
      loginForm.setFieldValue("password", "");
      setCode("");
      setEnrollment(null);
      setConfirmedBackup(null);
    };
  }, [loginForm]);

  const registration = useQuery({
    queryKey: ["registration-status"],
    queryFn: api.registrationStatus,
    staleTime: 0,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 5000,
  });
  const setupStatus = useQuery(setupStatusQueryOptions);

  const resetToPasswordForm = (reason?: unknown) => {
    enrollmentSeqRef.current += 1;
    setEnrollmentLoading(false);
    setChallenge(null);
    setEnrollment(null);
    setConfirmedBackup(null);
    setBackupSaved(false);
    loginForm.setFieldValue("password", "");
    setCode("");
    setUseRecoveryCode(false);
    if (reason !== undefined) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "auth.login.failed" },
      );
    }
  };

  const fetchEnrollment = async () => {
    const seq = ++enrollmentSeqRef.current;
    setEnrollmentLoading(true);
    setError(null);
    setCode("");
    try {
      const next = await api.beginLoginTwoFactorEnrollment();
      if (!mountedRef.current || seq !== enrollmentSeqRef.current) return;
      setEnrollment(next);
    } catch (reason) {
      if (!mountedRef.current || seq !== enrollmentSeqRef.current) return;
      setEnrollment(null);
      if (reason instanceof ApiRequestError && PENDING_RESET_CODES.has(reason.code ?? "")) {
        resetToPasswordForm(reason);
      } else {
        setError(
          reason instanceof Error && reason.message
            ? { kind: "raw", message: reason.message }
            : { kind: "key", key: "auth.login.twoFactorLoadQrFailed" },
        );
      }
    } finally {
      if (mountedRef.current && seq === enrollmentSeqRef.current) setEnrollmentLoading(false);
    }
  };

  const submit = async (values: { username: string; password: string }) => {
    if (loading) return;
    setError(null);
    setLoading(true);
    try {
      const result = await login((values.username ?? "").trim(), values.password ?? "");
      if (!mountedRef.current) return;
      if (isTwoFactorLoginChallenge(result)) {
        setChallenge(result);
        setCode("");
        setUseRecoveryCode(false);
        setEnrollment(null);
        setConfirmedBackup(null);
        setBackupSaved(false);
        if (!result.bound) {
          void fetchEnrollment();
        }
      }
    } catch (reason) {
      if (!mountedRef.current) return;
      setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.login.failed" });
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  };

  const submitVerify = async (overrideCode?: string, overrideRecovery?: boolean) => {
    const activeCode = overrideCode ?? code;
    const activeRecovery = overrideRecovery ?? useRecoveryCode;
    const valid = activeRecovery ? /^[0-9A-F]{32}$/.test(activeCode) : /^\d{6}$/.test(activeCode);
    if (submittingRef.current || loading || !valid) return;
    submittingRef.current = true;
    setError(null);
    setLoading(true);
    try {
      await verifyLoginTwoFactor(activeCode, activeRecovery);
    } catch (reason) {
      if (!mountedRef.current) return;
      if (reason instanceof ApiRequestError && PENDING_RESET_CODES.has(reason.code ?? "")) {
        resetToPasswordForm(reason);
      } else {
        setCode("");
        setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.login.failed" });
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  };

  const submitEnrollConfirm = async () => {
    if (!enrollment || submittingRef.current || loading || !/^\d{6}$/.test(code)) return;
    submittingRef.current = true;
    setError(null);
    setLoading(true);
    try {
      const result = await api.confirmLoginTwoFactorEnrollment(enrollment.id, code);
      if (!mountedRef.current) return;
      setEnrollment(null);
      setCode("");
      setBackupSaved(false);
      setConfirmedBackup(result);
    } catch (reason) {
      if (!mountedRef.current) return;
      setCode("");
      if (reason instanceof ApiRequestError && PENDING_RESET_CODES.has(reason.code ?? "")) {
        resetToPasswordForm(reason);
      } else {
        setError(reason instanceof Error && reason.message ? { kind: "raw", message: reason.message } : { kind: "key", key: "auth.login.failed" });
      }
    } finally {
      submittingRef.current = false;
      if (mountedRef.current) setLoading(false);
    }
  };

  const cancelChallenge = async () => {
    if (loading) return;
    enrollmentSeqRef.current += 1;
    setLoading(true);
    setError(null);
    try {
      await api.cancelLoginTwoFactor();
    } catch {
      // Cancel transport failures should still let the user return to password sign-in.
    } finally {
      if (mountedRef.current) {
        resetToPasswordForm();
        setLoading(false);
      }
    }
  };

  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);
  const resolvedSessionError = sessionError
    ? (sessionErrorCause !== undefined ? pageFailure(sessionErrorCause, locale).reason : sessionError)
    : null;

  if (!ready) return <AppLoading label={t("auth.sessionChecking")} />;
  if (resolvedSessionError) return <AuthFrame title={t("auth.login.title")}><Alert severity="error">{resolvedSessionError}</Alert><Button onClick={retrySession} sx={{ width: { xs: "100%", sm: "auto" } }}>{t("common.retry")}</Button></AuthFrame>;
  if (user) return <Navigate to={user.mustChangePassword ? "/change-password" : returnTo} replace />;

  const frameTitle = confirmedBackup
    ? t("auth.login.twoFactorBackupTitle")
    : challenge
      ? (challenge.bound ? t("auth.login.twoFactorVerifyTitle") : t("auth.login.twoFactorEnrollTitle"))
      : t("auth.login.title");

  if (confirmedBackup) {
    return (
      <AuthFrame title={frameTitle}>
        <BackupCodesPanel
          codes={confirmedBackup.recoveryCodes}
          saved={backupSaved}
          onSavedChange={setBackupSaved}
          intro={t("auth.login.twoFactorBackupIntro")}
          ariaLabel={t("auth.login.twoFactorBackupAriaLabel")}
          downloadLabel={t("auth.login.twoFactorDownloadBackup")}
          fileContent={t("auth.login.twoFactorBackupFileContent", { codes: confirmedBackup.recoveryCodes.join("\n") })}
          continueLabel={t("auth.login.twoFactorSavedContinue")}
          blockContinue
          onContinue={() => completeTwoFactorLogin(confirmedBackup.user)}
        />
      </AuthFrame>
    );
  }

  if (challenge?.bound) {
    return (
      <AuthFrame title={frameTitle}>
        <Form layout="vertical" onFinish={() => void submitVerify()}>
          <Stack spacing={2.5}>
            <Typography color="text.secondary">
              {useRecoveryCode ? t("auth.login.twoFactorRecoveryDesc") : t("auth.login.twoFactorOtpDesc")}
            </Typography>
            {useRecoveryCode ? (
              <RecoveryCodeInput value={code} onInput={setCode} disabled={loading} invalid={Boolean(error)} />
            ) : (
              <OneTimeCodeInput
                value={code}
                onInput={setCode}
                onComplete={(val) => void submitVerify(val, false)}
                disabled={loading}
                invalid={Boolean(error)}
              />
            )}
            {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
            <Button
              type="submit"
              variant="contained"
              size="large"
              fullWidth
              disabled={loading || !(useRecoveryCode ? /^[0-9A-F]{32}$/.test(code) : /^\d{6}$/.test(code))}
            >
              {loading ? t("auth.login.twoFactorVerifying") : t("auth.login.twoFactorVerifySubmit")}
            </Button>
            <Button
              type="button"
              variant="outlined"
              intent={useRecoveryCode ? "normal" : "warning"}
              fullWidth
              disabled={loading}
              onClick={() => {
                setUseRecoveryCode((value) => !value);
                setCode("");
                setError(null);
              }}
            >
              {useRecoveryCode ? t("auth.login.useOtpButton") : t("auth.login.useRecoveryButton")}
            </Button>
            <Button
              type="button"
              variant="text"
              fullWidth
              disabled={loading}
              onClick={() => void cancelChallenge()}
            >
              {t("auth.login.cancelTwoFactor")}
            </Button>
          </Stack>
        </Form>
      </AuthFrame>
    );
  }

  if (challenge && !challenge.bound) {
    return (
      <AuthFrame title={frameTitle}>
        <Stack spacing={2.5}>
          <Typography color="text.secondary">{t("auth.login.twoFactorEnrollIntro")}</Typography>
          {enrollmentLoading ? (
            <Stack spacing={2}>
              <Stack spacing={1.5} role="status" aria-label={t("auth.login.twoFactorLoadingQr")}>
                <Skeleton active />
              </Stack>
              <Button type="button" variant="text" fullWidth disabled={loading} onClick={() => void cancelChallenge()}>
                {t("auth.login.cancelTwoFactor")}
              </Button>
            </Stack>
          ) : !enrollment ? (
            <Stack spacing={2}>
              {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
              <Button type="button" variant="contained" fullWidth disabled={loading} onClick={() => void fetchEnrollment()}>
                {t("common.retry")}
              </Button>
              <Button type="button" variant="text" fullWidth disabled={loading} onClick={() => void cancelChallenge()}>
                {t("auth.login.cancelTwoFactor")}
              </Button>
            </Stack>
          ) : (
            <Stack spacing={2}>
              {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
              <TotpEnrollmentForm
                enrollment={enrollment}
                code={code}
                onCodeChange={setCode}
                onConfirm={() => void submitEnrollConfirm()}
                onSecondaryAction={() => void fetchEnrollment()}
                secondaryLabel={t("auth.login.twoFactorRefetchQr")}
                confirmLabel={t("auth.login.twoFactorConfirmBind")}
                secretAriaLabel={t("auth.login.twoFactorSecretLabel")}
                otpLabel={t("ui.verification.otpLabel")}
                scanIntro={t("auth.login.twoFactorScanQrIntro")}
                busy={loading}
                invalid={Boolean(error)}
                blockActions
                extraAction={
                  <Button type="button" variant="text" fullWidth disabled={loading} onClick={() => void cancelChallenge()}>
                    {t("auth.login.cancelTwoFactor")}
                  </Button>
                }
              />
            </Stack>
          )}
        </Stack>
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title={frameTitle}>
      {(location.state as {registered?:boolean} | null)?.registered && <Alert severity="success">{t("auth.login.registeredNotice")}</Alert>}
      <Form
        form={loginForm}
        layout="vertical"
        initialValues={{ username: defaults.username, password: defaults.password }}
        onFinish={(values) => void submit(values)}
      >
        <Form.Item name="username" label={t("auth.login.username")} required>
          <Input autoComplete="username" required autoFocus />
        </Form.Item>
        <Form.Item name="password" label={t("auth.login.password")} required>
          <Input
            type={showPassword ? "text" : "password"}
            autoComplete="current-password"
            required
            suffix={
              <IconButton
                type="button"
                onClick={() => setShowPassword((value) => !value)}
                aria-label={showPassword ? t("auth.login.hidePassword") : t("auth.login.showPassword")}
                edge="end"
              >
                {showPassword ? <VisibilityOffOutlined /> : <VisibilityOutlined />}
              </IconButton>
            }
          />
        </Form.Item>
        {errorMessage && <Alert severity="error" sx={{ mb: 2 }}>{errorMessage}</Alert>}
        <Button type="submit" variant="contained" size="large" disabled={loading} sx={{ width: { xs: "100%", sm: "auto" } }}>{loading ? t("auth.login.submitting") : t("auth.login.submit")}</Button>
      </Form>
      <Typography variant="body2" sx={{ mt: 2 }}><Link className="bk-auth-link" to="/forgot-password">{t("auth.login.forgotPassword")}</Link></Typography>
      {setupStatus.isSuccess && !setupStatus.isFetching && setupStatus.data.initialized === false && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
          {t("auth.login.firstTimePrompt")}<Link to="/setup">{t("auth.login.createOwner")}</Link>
        </Typography>
      )}
      {registration.data?.registrationEnabled && <Typography variant="body2" color="text.secondary" sx={{ mt: 3 }}>
        {t("auth.login.noAccountPrompt")} <Link aria-label={t("auth.login.registerAriaLabel")} to="/register">{t("auth.login.registerLink")}</Link>
      </Typography>}
      {defaults.hint && <Typography variant="caption" color="text.disabled" sx={{ display: "block", mt: 2 }}>
        {defaults.hint}
      </Typography>}
    </AuthFrame>
  );
}
