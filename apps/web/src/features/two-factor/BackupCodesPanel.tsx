// 展示一次性备用验证码并强制下载确认后再继续，避免在浏览器存储中留存明文凭证。
// Displays one-time backup codes and requires download confirmation before continuing, without persisting secrets in browser storage.
import { _AntButton as Button, Input } from "../../ui/antd";
import { useI18n } from "../../i18n/I18nContext";

export function BackupCodesPanel({
  codes,
  saved,
  onSavedChange,
  onContinue,
  continueLabel,
  busy = false,
  intro,
  ariaLabel,
  downloadLabel,
  fileContent,
  blockContinue = false,
}: {
  codes: string[];
  saved: boolean;
  onSavedChange: (saved: boolean) => void;
  onContinue: () => void;
  continueLabel: string;
  busy?: boolean;
  intro?: string;
  ariaLabel?: string;
  downloadLabel?: string;
  fileContent?: string;
  blockContinue?: boolean;
}) {
  const { t } = useI18n();
  const joined = codes.join("\n");
  return (
    <div className="bk-content-stack">
      <p>{intro ?? t("vault.gate.backupIntro")}</p>
      <Input.TextArea
        aria-label={ariaLabel ?? t("vault.gate.backupAriaLabel")}
        readOnly
        value={joined}
        autoSize={{ minRows: 10 }}
      />
      <div>
        <Button
          onClick={() => {
            const content = fileContent ?? t("vault.gate.backupFileContent", { codes: joined });
            const url = URL.createObjectURL(new Blob([content], { type: "text/plain" }));
            const anchor = document.createElement("a");
            anchor.href = url;
            anchor.download = "humite-2fa-backup-codes.txt";
            anchor.click();
            URL.revokeObjectURL(url);
            onSavedChange(true);
          }}
        >
          {downloadLabel ?? t("vault.gate.downloadBackup")}
        </Button>
      </div>
      <Button
        type="primary"
        block={blockContinue}
        disabled={!saved}
        loading={busy}
        onClick={onContinue}
      >
        {continueLabel}
      </Button>
    </div>
  );
}
