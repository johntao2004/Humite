// 个人账户两步验证管理区：所有已登录角色均可绑定、下载备用码或重新绑定，不依赖加密书库权限。
// Personal account 2FA section: allows every authenticated role to bind, download backup codes, or rebind independently of Vault permissions.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../auth/AuthContext";
import { FormActions } from "../components/PageHeader";
import { BackupCodesPanel } from "../features/two-factor/BackupCodesPanel";
import { TotpEnrollmentForm } from "../features/two-factor/TotpEnrollmentForm";
import { vaultAccessApi, type Enrollment } from "../features/vault/access-api";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import { Form, Input } from "../ui/antd";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { Stack, Typography } from "../ui/primitives";
import { OneTimeCodeInput, RecoveryCodeInput } from "../ui/VerificationDialog";

type AccountTwoFactorError =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

export function AccountTwoFactorSection() {
  const { user } = useAuth();
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["account-two-factor-status", user?.id],
    queryFn: vaultAccessApi.status,
    enabled: Boolean(user?.id),
    retry: false,
  });

  const [beginForm] = Form.useForm<{ password: string }>();
  const [rebindForm] = Form.useForm<{ password: string }>();
  const [beginPassword, setBeginPassword] = useState("");
  const [rebindPassword, setRebindPassword] = useState("");

  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [savedBackup, setSavedBackup] = useState(false);
  const [rebindOpen, setRebindOpen] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<AccountTwoFactorError>(null);
  const [notice, setNotice] = useState<MessageKey | null>(null);
  const mounted = useRef(true);
  const submittingRef = useRef(false);

  useEffect(() => {
    mounted.current = true;
    submittingRef.current = false;
    return () => {
      mounted.current = false;
      submittingRef.current = false;
      setEnrollment(null);
      beginForm.resetFields();
      rebindForm.resetFields();
      setBeginPassword("");
      setRebindPassword("");
      setCode("");
      setCodes([]);
      setSavedBackup(false);
    };
  }, [beginForm, rebindForm, user?.id]);

  const errorMessage = !error ? "" : error.kind === "raw" ? error.message : t(error.key);

  async function handleBegin(values: { password: string }) {
    const password = values.password ?? "";
    if (!password || busy || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const value = await vaultAccessApi.begin(password);
      if (!mounted.current) return;
      setEnrollment(value);
      beginForm.resetFields();
      setBeginPassword("");
      setCode("");
    } catch (reason) {
      if (!mounted.current) return;
      setError(
        reason instanceof Error && reason.message.trim()
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "profile.twoFactor.actionFailed" },
      );
    } finally {
      submittingRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function handleConfirm() {
    if (!enrollment || busy || submittingRef.current || !/^\d{6}$/.test(code)) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      const value = await vaultAccessApi.confirm(enrollment.id, code);
      if (!mounted.current) return;
      setEnrollment(null);
      setCode("");
      setCodes(value.recoveryCodes);
      setSavedBackup(false);
    } catch (reason) {
      if (!mounted.current) return;
      setCode("");
      setError(
        reason instanceof Error && reason.message.trim()
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "profile.twoFactor.actionFailed" },
      );
    } finally {
      submittingRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  async function handleRebind(values: { password: string }) {
    const password = values.password ?? "";
    const codeValid = recovery ? /^[0-9A-F]{32}$/.test(code) : /^\d{6}$/.test(code);
    if (!password || !codeValid || busy || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await vaultAccessApi.reset(password, code, recovery);
      if (!mounted.current) return;
      setRebindOpen(false);
      setRecovery(false);
      rebindForm.resetFields();
      setRebindPassword("");
      setCode("");
      setNotice("profile.twoFactor.reboundNotice");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["account-two-factor-status"] }),
        queryClient.invalidateQueries({ queryKey: ["vault-two-factor"] }),
      ]);
    } catch (reason) {
      if (!mounted.current) return;
      setCode("");
      setError(
        reason instanceof Error && reason.message.trim()
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "profile.twoFactor.actionFailed" },
      );
    } finally {
      submittingRef.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  const data = query.data;

  return (
    <Stack component="section" aria-label={t("profile.twoFactor.sectionTitle")} className="bk-form-section" spacing={2}>
      <Typography component="h2" variant="h4">{t("profile.twoFactor.sectionTitle")}</Typography>
      <Typography color="text.secondary">{t("profile.twoFactor.description")}</Typography>

      {query.isPending ? (
        <Typography>{t("profile.twoFactor.loading")}</Typography>
      ) : query.isError || !data ? (
        <Alert
          severity="error"
          action={<Button variant="outlined" size="small" onClick={() => void query.refetch()}>{t("common.retry")}</Button>}
        >
          {t("profile.twoFactor.loadError")}
        </Alert>
      ) : !data.configured ? (
        <Alert severity="warning">{t("profile.twoFactor.notConfigured")}</Alert>
      ) : codes.length > 0 ? (
        <BackupCodesPanel
          codes={codes}
          saved={savedBackup}
          onSavedChange={setSavedBackup}
          intro={t("profile.twoFactor.backupIntro")}
          continueLabel={t("profile.twoFactor.savedBackupDone")}
          onContinue={() => {
            setCodes([]);
            setSavedBackup(false);
            setNotice(null);
            void queryClient.invalidateQueries({ queryKey: ["account-two-factor-status"] });
            void queryClient.invalidateQueries({ queryKey: ["vault-two-factor"] });
          }}
        />
      ) : !data.bound ? (
        <Stack spacing={2}>
          {notice && <Alert severity="info">{t(notice)}</Alert>}
          <Typography>{t("profile.twoFactor.unboundStatus")}</Typography>
          {!enrollment ? (
            <Form form={beginForm} layout="vertical" onFinish={(values) => void handleBegin(values)}>
              <Form.Item name="password" label={t("vault.gate.currentPasswordLabel")} required>
                <Input.Password autoComplete="current-password" disabled={busy} onChange={(e) => setBeginPassword(e.target.value)} />
              </Form.Item>
              <FormActions>
                <Button variant="contained" type="submit" disabled={!beginPassword || busy} sx={{ width: { xs: "100%", sm: "auto" } }}>
                  {t("vault.gate.fetchQrButton")}
                </Button>
              </FormActions>
            </Form>
          ) : (
            <TotpEnrollmentForm
              enrollment={enrollment}
              code={code}
              onCodeChange={setCode}
              onConfirm={() => void handleConfirm()}
              onSecondaryAction={() => {
                setEnrollment(null);
                setCode("");
                setError(null);
              }}
              secondaryLabel={t("vault.gate.refetchQrButton")}
              busy={busy}
              invalid={Boolean(errorMessage)}
            />
          )}
        </Stack>
      ) : (
        <Stack spacing={2}>
          <Alert severity="success">{t("profile.twoFactor.boundStatus")}</Alert>
          {Boolean(data.loginTwoFactorEnabled) && (
            <Alert severity="info">{t("profile.twoFactor.loginPolicyActiveHint")}</Alert>
          )}
          {!rebindOpen ? (
            <FormActions>
              <Button
                variant="outlined"
                intent="normal"
                onClick={() => {
                  setRebindOpen(true);
                  setError(null);
                  rebindForm.resetFields();
                  setRebindPassword("");
                  setCode("");
                  setRecovery(false);
                }}
                sx={{ width: { xs: "100%", sm: "auto" } }}
              >
                {t("vault.gate.rebindButton")}
              </Button>
            </FormActions>
          ) : (
            <Form form={rebindForm} layout="vertical" onFinish={(values) => void handleRebind(values)}>
              <Form.Item name="password" label={t("vault.gate.currentPasswordLabel")} required>
                <Input.Password autoComplete="current-password" disabled={busy} onChange={(e) => setRebindPassword(e.target.value)} />
              </Form.Item>
              <Stack spacing={1} sx={{ mb: 2 }}>
                <div className="bk-verification-field-header">
                  <span className="bk-field-label">
                    {recovery ? t("ui.verification.recoveryCodeLabel") : t("ui.verification.otpLabel")}
                  </span>
                  <Button
                    variant="text"
                    size="small"
                    type="button"
                    className="bk-verification-mode-toggle"
                    disabled={busy}
                    onClick={() => {
                      setRecovery((value) => !value);
                      setCode("");
                      setError(null);
                    }}
                  >
                    {recovery ? t("vault.gate.useOtpButton") : t("vault.gate.useRecoveryButton")}
                  </Button>
                </div>
                <Form.Item style={{ marginBottom: 0 }}>
                  {recovery ? (
                    <RecoveryCodeInput value={code} onInput={setCode} disabled={busy} invalid={Boolean(errorMessage)} autoFocus={false} />
                  ) : (
                    <OneTimeCodeInput value={code} onInput={setCode} disabled={busy} invalid={Boolean(errorMessage)} autoFocus={false} />
                  )}
                </Form.Item>
              </Stack>
              <FormActions>
                <Button
                  variant="contained"
                  intent="danger"
                  type="submit"
                  disabled={busy || !rebindPassword || !(recovery ? /^[0-9A-F]{32}$/.test(code) : /^\d{6}$/.test(code))}
                >
                  {t("vault.gate.verifyAndRebind")}
                </Button>
                <Button
                  variant="outlined"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setRebindOpen(false);
                    rebindForm.resetFields();
                    setRebindPassword("");
                    setCode("");
                    setRecovery(false);
                    setError(null);
                  }}
                >
                  {t("common.cancel")}
                </Button>
              </FormActions>
            </Form>
          )}
        </Stack>
      )}

      {errorMessage && <Alert severity="error">{errorMessage}</Alert>}
    </Stack>
  );
}
