import { type ReactNode, useEffect, useRef } from "react";
import AntInput from "antd/es/input";
import type { TextAreaRef } from "antd/es/input/TextArea";
import AntModal from "antd/es/modal";
import AntAlert from "antd/es/alert";
import type { OTPRef } from "antd/es/input/OTP";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";
import "./verification.css";

const RECOVERY_CODE_LENGTH = 32;

function normalizeRecoveryCode(text: string): string {
  return text.replace(/[^0-9a-f]/gi, "").toUpperCase().slice(0, RECOVERY_CODE_LENGTH);
}

function formatRecoveryCode(raw: string): string {
  return raw.match(/.{1,8}/g)?.join("-") ?? "";
}

function recoveryCaretForHexOffset(hexCount: number): number {
  const clamped = Math.max(0, Math.min(hexCount, RECOVERY_CODE_LENGTH));
  return clamped + Math.floor(Math.max(0, clamped - 1) / 8);
}

export function VerificationDialog({ title, description, error, onCancel, children }: {
  title: string; description: string; error?: string; onCancel: () => void; children: ReactNode;
}) {
  return <AntModal open centered title={title} width={tokens.layout.touchTarget * 10} footer={null} destroyOnHidden onCancel={onCancel}
    classNames={{ header: "bk-verification-heading", body: "bk-verification-body" }}>
    <p className="bk-verification-description">{description}</p>
    {error && <AntAlert type="error" title={error} showIcon />}
    {children}
  </AntModal>;
}

/** Native Ant OTP keeps paste, keyboard navigation and autofill in one shared control. */
export function OneTimeCodeInput({ value, onInput, onComplete, disabled, invalid, label, autoFocus = true }: {
  value: string; onInput: (value: string) => void; onComplete?: (value: string) => void;
  disabled?: boolean; invalid?: boolean; label?: string; autoFocus?: boolean;
}) {
  const { t } = useI18n();
  return <VerificationCodeInput value={value} onInput={onInput} onComplete={onComplete} disabled={disabled} invalid={invalid}
    autoFocus={autoFocus} label={label ?? t("ui.verification.otpLabel")} length={6} inputMode="numeric" formatter={text => text.replace(/\D/g, "")} />;
}

/** Recovery codes use a single auto-hyphenated 8-8-8-8 monospace field that wraps cleanly on narrow screens. */
export function RecoveryCodeInput({ value, onInput, disabled, invalid, label, autoFocus = true }: {
  value: string; onInput: (value: string) => void; disabled?: boolean; invalid?: boolean; label?: string; autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const inputRef = useRef<TextAreaRef>(null);
  const pendingCaret = useRef<number | null>(null);
  const normalizedValue = normalizeRecoveryCode(value);
  const formattedValue = formatRecoveryCode(normalizedValue);

  useEffect(() => {
    if (disabled) return;
    if (!value) {
      if (autoFocus) inputRef.current?.focus();
      pendingCaret.current = null;
      return;
    }
    if (pendingCaret.current === null) return;
    const target = pendingCaret.current;
    pendingCaret.current = null;
    const frame = requestAnimationFrame(() => {
      const el = inputRef.current?.resizableTextArea?.textArea;
      if (el && document.activeElement === el) {
        el.setSelectionRange(target, target);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, disabled, value]);

  return (
    <div className="bk-verification-code bk-verification-recovery">
      <AntInput.TextArea
        ref={inputRef}
        aria-label={label ?? t("ui.verification.recoveryCodeLabel")}
        value={formattedValue}
        disabled={disabled}
        className="bk-recovery-input"
        autoSize={{ minRows: 1, maxRows: 2 }}
        placeholder="XXXXXXXX-XXXXXXXX-XXXXXXXX-XXXXXXXX"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        status={invalid ? "error" : undefined}
        onChange={event => {
          const raw = normalizeRecoveryCode(event.target.value);
          const cursor = event.target.selectionStart ?? event.target.value.length;
          const hexBefore = normalizeRecoveryCode(event.target.value.slice(0, cursor)).length;
          pendingCaret.current = recoveryCaretForHexOffset(hexBefore);
          onInput(raw);
        }}
        onKeyDown={event => {
          if (disabled) return;
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
            return;
          }
          if (event.key !== "Backspace") return;
          const el = event.currentTarget;
          const start = el.selectionStart ?? 0;
          const end = el.selectionEnd ?? start;
          if (start !== end || start <= 0 || formattedValue[start - 1] !== "-") return;
          event.preventDefault();
          const hexBefore = normalizeRecoveryCode(formattedValue.slice(0, start)).length;
          if (hexBefore <= 0) return;
          const nextRaw = normalizedValue.slice(0, hexBefore - 1) + normalizedValue.slice(hexBefore);
          pendingCaret.current = recoveryCaretForHexOffset(hexBefore - 1);
          onInput(nextRaw);
        }}
        onPaste={event => {
          event.preventDefault();
          if (disabled) return;
          const pasted = normalizeRecoveryCode(event.clipboardData.getData("text"));
          if (!pasted) return;
          if (pasted.length === RECOVERY_CODE_LENGTH) {
            pendingCaret.current = 35;
            onInput(pasted);
            return;
          }
          const el = event.currentTarget;
          const start = el.selectionStart ?? formattedValue.length;
          const end = el.selectionEnd ?? start;
          const selStartHex = normalizeRecoveryCode(formattedValue.slice(0, start)).length;
          const selEndHex = normalizeRecoveryCode(formattedValue.slice(0, end)).length;
          const next = (
            normalizedValue.slice(0, selStartHex) +
            pasted +
            normalizedValue.slice(selEndHex)
          ).slice(0, RECOVERY_CODE_LENGTH);
          pendingCaret.current = recoveryCaretForHexOffset(Math.min(selStartHex + pasted.length, RECOVERY_CODE_LENGTH));
          onInput(next);
        }}
      />
      <div className="bk-recovery-meta" aria-hidden="true">
        <span>{normalizedValue.length} / {RECOVERY_CODE_LENGTH}</span>
      </div>
    </div>
  );
}

function VerificationCodeInput({ value, onInput, onComplete, disabled, invalid, label, length, inputMode, formatter, autoFocus = true }: {
  value: string; onInput: (value: string) => void; onComplete?: (value: string) => void;
  disabled?: boolean; invalid?: boolean; label: string; length: number; inputMode: "numeric" | "text";
  formatter: (text: string) => string; autoFocus?: boolean;
}) {
  const ref = useRef<OTPRef>(null);
  const pastedFocus = useRef<number | null>(null);
  useEffect(() => {
    if (disabled) return;
    if (!value) {
      if (autoFocus) ref.current?.focus();
      pastedFocus.current = null;
      return;
    }
    const target = pastedFocus.current ?? (value.length === length ? length - 1 : null);
    pastedFocus.current = null;
    if (target === null) return;
    // Ant mirrors controlled values in an effect; focus only once the cells have committed.
    const frame = requestAnimationFrame(() => ref.current?.nativeElement.querySelectorAll("input")[target]?.focus());
    return () => cancelAnimationFrame(frame);
  }, [autoFocus, disabled, value, length]);
  return <div className="bk-verification-code"
    onPasteCapture={event => {
      // Normalize before Ant distributes characters, so printed separators never consume a cell.
      event.preventDefault(); event.stopPropagation();
      if (disabled) return;
      const pasted = formatter(event.clipboardData.getData("text"));
      if (!pasted || pasted.length > length) return;
      const fields = Array.from(ref.current?.nativeElement.querySelectorAll("input") ?? []);
      const start = pasted.length === length ? 0 : Math.max(0, fields.indexOf(event.target as HTMLInputElement));
      const next = (value.slice(0, start) + pasted + value.slice(start + pasted.length)).slice(0, length);
      pastedFocus.current = Math.min(start + pasted.length, length - 1);
      onInput(next);
      if (next.length === length) onComplete?.(next);
    }}>
    <AntInput.OTP ref={ref} aria-label={label} length={length} value={value} disabled={disabled}
    className="bk-one-time-code" size="large" inputMode={inputMode}
    separator={index => (index === 2 ? <span className="bk-otp-separator" aria-hidden="true">—</span> : null)}
    autoComplete="one-time-code" spellCheck={false}
    status={invalid ? "error" : undefined} formatter={formatter}
    onInput={cells => onInput(cells.join(""))} onChange={onComplete} />
  </div>;
}
