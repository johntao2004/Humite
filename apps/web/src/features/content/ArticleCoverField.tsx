import { useId, useRef } from "react";
import { useI18n } from "../../i18n/I18nContext";
import { Button } from "../../ui/buttons";

export function ArticleCoverField({ value, disabled, readOnly, onImport, onRemove }: {
  value?: string;
  disabled: boolean;
  readOnly: boolean;
  onImport: (file: File) => Promise<void>;
  onRemove: () => void;
}) {
  const { t } = useI18n();
  const labelId = useId();
  const input = useRef<HTMLInputElement>(null);
  const safeSource = value && (/^\/api\/v1\/articles\/assets\/[0-9a-f-]{36}$/iu.test(value)
    || /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/iu.test(value)) ? value : undefined;
  const preview = safeSource ? <img className="bk-article-cover-preview" src={safeSource} alt={t("content.cover.previewAlt")} />
    : <span className="bk-field-helper">{readOnly ? t("content.cover.emptyReadOnly") : t("content.cover.uploadHint")}</span>;
  return <section className="bk-article-cover-field" aria-labelledby={labelId}>
    <span id={labelId} className="bk-field-label">{t("content.cover.label")}</span>
    {readOnly ? <div className="bk-article-cover-frame">{preview}</div>
      : <button type="button" className="bk-article-cover-frame bk-article-cover-upload" disabled={disabled}
        aria-label={safeSource ? t("content.cover.replaceAriaLabel") : t("content.cover.uploadAriaLabel")} onClick={() => input.current?.click()}>{preview}</button>}
    {!readOnly && <>
      {safeSource && <div className="bk-article-cover-actions"><Button disabled={disabled} aria-label={t("content.cover.removeAriaLabel")} onClick={onRemove}>{t("content.cover.removeButton")}</Button></div>}
      <input ref={input} hidden type="file" aria-label={t("content.cover.inputAriaLabel")} accept="image/jpeg,image/png,image/webp" disabled={disabled}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && !disabled) void onImport(file);
        }} />
    </>}
  </section>;
}
