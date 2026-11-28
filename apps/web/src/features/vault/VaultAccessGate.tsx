import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { PageContainer, PageHeader } from "../../components/PageHeader";
import { _AntButton as Button, _AntAlert as Alert, _AntCard as Card, Input, Skeleton, Form } from "../../ui/antd";
import { vaultAccessApi, type Enrollment } from "./access-api";
import { BackupCodesPanel } from "../two-factor/BackupCodesPanel";
import { TotpEnrollmentForm } from "../two-factor/TotpEnrollmentForm";
import { OneTimeCodeInput, RecoveryCodeInput, VerificationDialog } from "../../ui/VerificationDialog";
import { useI18n } from "../../i18n/I18nContext";
import "../content/content.css";

/** No vault content mounts until the server confirms the current session's second factor. */
export function VaultAccessGate({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const checkedVisit = useRef(false);
  const query = useQuery({ queryKey: ["vault-two-factor"], queryFn: async () => {
    if (!checkedVisit.current) { await vaultAccessApi.lock(); checkedVisit.current = true; }
    return vaultAccessApi.status();
  }, refetchInterval: 15_000, refetchOnWindowFocus: "always", staleTime: 0, retry: false });
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [password, setPassword] = useState(""), [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>([]), [saved, setSaved] = useState(false);
  const [recovery, setRecovery] = useState(false), [reset, setReset] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  // Close this visit even when an outstanding request fails; remote unlocks never reopen it.
  const [closed, setClosed] = useState(false);
  const mounted = useRef(true);
  const epoch = useRef(0);
  const close = useCallback(() => {
    epoch.current++;
    setClosed(true); setPassword(""); setCode(""); setEnrollment(null); setCodes([]);
    setRecovery(false); setReset(false); setSaved(false); setError("");
    void vaultAccessApi.lock().finally(() => { if (mounted.current) void query.refetch(); }).catch(() => undefined);
  }, [query.refetch]);
  useEffect(() => {
    mounted.current = true;
    const lock = () => close();
    window.addEventListener("humite:vault-lock", lock);
    window.addEventListener("humite:vault-access-required", lock);
    return () => {
      mounted.current = false;
      epoch.current++;
      window.removeEventListener("humite:vault-lock", lock);
      window.removeEventListener("humite:vault-access-required", lock);
      void vaultAccessApi.lock().catch(() => undefined);
    };
  }, [close]);
  // Never retain enrollment secrets or codes across a hidden tab or page departure.
  useEffect(() => {
    const hide = () => { if (document.visibilityState === "hidden") close(); };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", close);
    return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", close); };
  }, [close]);
  useEffect(() => {
    if (!query.data?.verified || closed || codes.length) return;
    const timer = window.setTimeout(close, Math.max(0, query.data.expiresAt - Date.now()));
    return () => clearTimeout(timer);
  }, [query.data?.verified, query.data?.expiresAt, closed, codes.length, close]);
  useEffect(() => {
    if (!query.data?.verified || closed) return;
    let active = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void vaultAccessApi.renew().then(status => {
        if (active) queryClient.setQueryData(["vault-two-factor"], status);
      }).catch(() => { if (active) close(); });
    }, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [query.data?.verified, closed, close, queryClient]);
  const run = async (work: (active: () => boolean) => Promise<void>) => {
    const started = epoch.current;
    const active = () => mounted.current && started === epoch.current;
    setBusy(true); setError("");
    try { await work(active); }
    catch (reason) { if (active()) setError(reason instanceof Error && reason.message.trim() ? reason.message : t("vault.gate.actionFailed")); }
    finally {
      if (!active()) void vaultAccessApi.lock().catch(() => undefined);
      if (mounted.current) setBusy(false);
    }
  };
  const refresh = async () => { setCode(""); setPassword(""); setClosed(false); await query.refetch(); };
  const submitting = useRef(false);
  const submitVerification = (value = code) => {
    if (submitting.current || busy || !(recovery ? /^[0-9A-F]{32}$/.test(value) : /^\d{6}$/.test(value)) || (reset && !password)) return;
    submitting.current = true;
    const started = epoch.current;
    void run(async active => {
      if (reset) { await vaultAccessApi.reset(password, value, recovery); if (!active()) return; setReset(false); }
      else await vaultAccessApi.verify(value, recovery);
      if (active()) await refresh();
    }).finally(() => {
      submitting.current = false;
      if (mounted.current && started === epoch.current) setCode("");
    });
  };
  const data = query.data;
  const verificationDialog = data?.enabled && data.configured && data.bound && !codes.length;
  if (query.isFetchedAfterMount && data?.enabled && data.configured && data.verified && !closed && !codes.length && !reset && !query.isError) return children;
  return <PageContainer>
    <PageHeader title={t("vault.gate.title")} />
    <div className="bk-content-stack">
      {error && !verificationDialog && <Alert type="error" title={error} closable onClose={() => setError("")} />}
      {query.isPending ? <Skeleton active /> : query.isError ? <Alert type="error" title={t("vault.gate.statusError")} action={<Button onClick={() => void query.refetch()}>{t("common.retry")}</Button>} />
        : !data?.enabled ? <Alert type="info" title={t("vault.gate.notEnabledTitle")} description={t("vault.gate.notEnabledDesc")} />
        : !data.configured ? <Alert type="warning" title={t("vault.gate.notConfiguredTitle")} />
        : codes.length ? <Card title={t("vault.gate.backupCardTitle")}>
          <BackupCodesPanel
            codes={codes}
            saved={saved}
            onSavedChange={setSaved}
            continueLabel={t("vault.gate.savedBackupContinue")}
            busy={busy}
            onContinue={() => void run(async () => { setCodes([]); setSaved(false); await refresh(); })}
          />
        </Card>
        : !data.bound ? <Card title={t("vault.gate.bindCardTitle")}>
          <div className="bk-content-stack">
            <p>{t("vault.gate.bindIntro")}</p>
            {!enrollment ? <Form layout="vertical" onFinish={() => void run(async active => { const value = await vaultAccessApi.begin(password); if (!active()) return; setEnrollment(value); setPassword(""); setCode(""); })}>
              <Form.Item label={t("vault.gate.currentPasswordLabel")}><Input.Password aria-label={t("vault.gate.currentPasswordLabel")} value={password} autoComplete="current-password" onChange={e => setPassword(e.target.value)} /></Form.Item>
              <Button type="primary" htmlType="submit" disabled={!password} loading={busy}>{t("vault.gate.fetchQrButton")}</Button>
            </Form> : (
              <TotpEnrollmentForm
                enrollment={enrollment}
                code={code}
                onCodeChange={setCode}
                onConfirm={() => void run(async active => { const value = await vaultAccessApi.confirm(enrollment.id, code); if (!active()) return; setEnrollment(null); setCode(""); setCodes(value.recoveryCodes); setSaved(false); })}
                onSecondaryAction={() => { setEnrollment(null); setCode(""); }}
                secondaryLabel={t("vault.gate.refetchQrButton")}
                busy={busy}
                invalid={Boolean(error)}
              />
            )}
          </div>
        </Card> : <VerificationDialog title={reset ? t("vault.gate.resetTitle") : t("vault.gate.verifyTitle")}
          description={reset ? t("vault.gate.resetDescription") : recovery ? t("vault.gate.recoveryDescription") : t("vault.gate.otpDescription")}
          error={error} onCancel={() => { close(); navigate("/library", { replace: true }); }}>
          <Form layout="vertical" onFinish={() => submitVerification()}>
            {reset && <Form.Item label={t("vault.gate.currentPasswordLabel")}><Input.Password aria-label={t("vault.gate.currentPasswordLabel")} value={password} autoComplete="current-password" onChange={e => setPassword(e.target.value)} /></Form.Item>}
            <Form.Item>{recovery
              ? <RecoveryCodeInput value={code} onInput={setCode} disabled={busy} invalid={Boolean(error)} />
              : <OneTimeCodeInput value={code} onInput={setCode} onComplete={reset ? undefined : value => submitVerification(value)} disabled={busy} invalid={Boolean(error)} />}
            </Form.Item>
            {!reset && !recovery && busy && <p className="bk-verification-status" role="status">{t("vault.gate.verifying")}</p>}
            <div className="bk-verification-actions">
              {(reset || recovery) && <Button type="primary" block intent={reset ? "danger" : "normal"} htmlType="submit" disabled={!(recovery ? /^[0-9A-F]{32}$/.test(code) : /^\d{6}$/.test(code)) || (reset && !password)} loading={busy}>{reset ? t("vault.gate.verifyAndRebind") : t("vault.gate.verifyAndEnter")}</Button>}
              <Button type="default" intent={recovery ? "normal" : "warning"} block disabled={busy} onClick={() => { setRecovery(!recovery); setCode(""); setError(""); }}>{recovery ? t("vault.gate.useOtpButton") : t("vault.gate.useRecoveryButton")}</Button>
              <Button type="default" block disabled={busy} onClick={() => { setReset(!reset); setPassword(""); setCode(""); setError(""); }}>{reset ? t("vault.gate.backToVerifyButton") : t("vault.gate.rebindButton")}</Button>
            </div>
          </Form>
        </VerificationDialog>}
    </div>
  </PageContainer>;
}
