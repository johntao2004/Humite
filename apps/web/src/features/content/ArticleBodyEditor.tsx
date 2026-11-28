import { useI18n } from "../../i18n/I18nContext";
import { MarkdownEditor } from "./MarkdownEditor";

export function ArticleBodyEditor({ markdown, onChange, disabled, onImportImages }: {
  markdown: string;
  onChange: (value: string) => void;
  disabled: boolean;
  onImportImages: (files: File[]) => Promise<string | undefined>;
}) {
  const { t } = useI18n();
  return <section aria-label={t("content.body.sectionAriaLabel")} className="bk-article-body-editor bk-content-stack">
    <span className="bk-field-label">{t("content.body.label")}</span>
    <MarkdownEditor value={markdown} onChange={onChange} label={t("content.body.editorLabel")} mode="article" disabled={disabled} onImportFiles={onImportImages} />
    <span className="bk-field-helper">{t("content.body.helper")}</span>
  </section>;
}
