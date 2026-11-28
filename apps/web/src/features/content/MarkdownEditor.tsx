import { lazy, Suspense } from "react";
import { useI18n } from "../../i18n/I18nContext";

export type MarkdownEditorProps = {
  value: string;
  onChange: (markdown: string) => void;
  label: string;
  mode: "article" | "note";
  disabled?: boolean;
  maxLength?: number;
  placeholder?: string;
  autoFocus?: boolean;
  onImportFiles?: (files: File[]) => Promise<string | undefined>;
};

const MarkdownEditorImpl = lazy(() => import("./MarkdownEditorImpl"));

export function MarkdownEditor(props: MarkdownEditorProps) {
  const { t } = useI18n();
  return <Suspense fallback={<div className="bk-markdown-editor-loading" role="status" aria-label={t("content.markdown.loadingEditor")} />}>
    <MarkdownEditorImpl {...props} />
  </Suspense>;
}
