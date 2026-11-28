// 共享 TOTP 绑定表单：展示二维码、手动密钥及 6 位动态验证码确认步骤。
// Shared TOTP enrollment form presenting QR code, manual setup key, and 6-digit confirmation.
import type { ReactNode } from "react";
import type { TwoFactorEnrollment } from "../../domain/types";
import { useI18n } from "../../i18n/I18nContext";
import { _AntButton as Button, Form, Input, QRCode } from "../../ui/antd";
import { OneTimeCodeInput } from "../../ui/VerificationDialog";

export function TotpEnrollmentForm({
  enrollment,
  code,
  onCodeChange,
  onConfirm,
  onSecondaryAction,
  secondaryLabel,
  confirmLabel,
  secretAriaLabel,
  otpLabel,
  scanIntro,
  busy,
  invalid,
  blockActions = false,
  extraAction,
}: {
  enrollment: TwoFactorEnrollment;
  code: string;
  onCodeChange: (code: string) => void;
  onConfirm: () => void;
  onSecondaryAction: () => void;
  secondaryLabel: string;
  confirmLabel?: string;
  secretAriaLabel?: string;
  otpLabel?: string;
  scanIntro?: string;
  busy: boolean;
  invalid: boolean;
  blockActions?: boolean;
  extraAction?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div className="bk-totp-enrollment">
      <QRCode value={enrollment.uri} />
      <p>{scanIntro ?? t("vault.gate.scanQrIntro")}</p>
      <Input className="bk-totp-secret-input" aria-label={secretAriaLabel ?? t("vault.gate.bindSecretAriaLabel")} readOnly value={enrollment.secret} />
      <Form layout="vertical" onFinish={onConfirm}>
        <Form.Item label={otpLabel ?? t("vault.gate.otpLabel")}>
          <OneTimeCodeInput value={code} onInput={onCodeChange} disabled={busy} invalid={invalid} />
        </Form.Item>
        <div className={blockActions ? "bk-verification-actions" : "bk-totp-enrollment-actions"}>
          <Button type="primary" block={blockActions} htmlType="submit" disabled={!/^\d{6}$/.test(code)} loading={busy}>
            {confirmLabel ?? t("vault.gate.confirmBindButton")}
          </Button>
          <Button block={blockActions} disabled={busy} onClick={onSecondaryAction}>
            {secondaryLabel}
          </Button>
          {extraAction}
        </div>
      </Form>
    </div>
  );
}
