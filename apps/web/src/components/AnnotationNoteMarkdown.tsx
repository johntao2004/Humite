import { useMemo } from "react";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import type { AppLocale } from "../i18n/types";
import { Box, type SxProps, type UiTheme } from "../ui/primitives";
import { reviewMarkdownToHtml } from "../features/reviews/markdown";

/** Safe, no-fetch presentation shared by private annotation notes. */
export function AnnotationNoteMarkdown({ markdown, className, sx }: { markdown: string; className?: string; sx?: SxProps<UiTheme> }) {
  const { locale } = useI18n();
  const html = useMemo(() => reviewMarkdownToHtml(markdown, locale), [locale, markdown]);
  return <Box className={className ?? "bk-content-prose bk-markdown-prose bk-article-markdown-preview"} sx={sx} dangerouslySetInnerHTML={{ __html: html }} />;
}

export function annotationNotePlainText(markdown: string, locale: AppLocale = getActiveLocale()) {
  return new DOMParser().parseFromString(reviewMarkdownToHtml(markdown, locale), "text/html").body.textContent?.replace(/\s+/gu, " ").trim() ?? "";
}
