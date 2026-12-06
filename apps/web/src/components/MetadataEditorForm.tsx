import { useIsMutating } from "@tanstack/react-query";
import { BookMetadataLayout, bookMetadataFieldsSx, bookMetadataTitleSx } from "./BookMetadataLayout";
import { ActionToolbar } from "./PageHeader";
import type { BookIdentifier, BookKnowledgeDraft } from "../domain/types";
import { BookIdentifiersField } from "./BookIdentifiersField";
import { KnowledgePointField } from "./KnowledgePointField";
import { SeriesField } from "./SeriesField";
import { parseLanguages, serializeLanguages } from "../domain/languages";
import { LanguageField } from "./LanguageField";
import { TagField, parseTags } from "./TagField";
import { AiAssistantButton } from "../features/ai/AiAssistant";
import { BookContentSuggestionButton, type ContentMetadataSource } from "./BookContentSuggestionButton";
import { useId, useMemo, type ReactNode } from "react";
import { Box, FormControl, InputLabel, Stack, Typography } from "@/ui/primitives";
import { InputActionGroup, Rate, Switch, TextField } from "@/ui/forms";
import { Divider } from "@/ui/feedback";
import { useI18n } from "../i18n/I18nContext";
import { tokens } from "../theme/tokens";
import { PublicationMonthField } from "../ui/PublicationMonthField";

export interface MetadataEditorValues {
  title: string;
  subtitle: string;
  authors: string;
  translators: string;
  language: string;
  publisher: string;
  publishedDate: string;
  identifiers: BookIdentifier[];
  rating: number;
  series: string;
  seriesIndex: string;
  tags: string;
  description: string;
  publiclyVisible?: boolean;
}

// 已入库书籍与暂存上传共用同一个书目表单。
/** Both saved books and staged uploads render this single bibliographic form. */
export function MetadataEditorForm({
  value,
  onChange,
  coverUrl,
  coverAlt,
  coverActions,
  coverDetails,
  extraFields,
  children,
  disabled = false,
  aiEnabled = false,
  aiContentSource,
  actions,
  knowledgeDraft,
  onKnowledgeChange,
  knowledgeLoading,
  knowledgeError,
  onRetryKnowledge,
  knowledgeAvailable = true,
  knowledgeTerms,
  onKnowledgeTermsChange,
  showPubliclyVisible = false,
}: {
  value: MetadataEditorValues;
  onChange: (key: keyof MetadataEditorValues, value: string | boolean | number | BookIdentifier[]) => void;
  coverUrl?: string;
  coverAlt: string;
  coverActions: ReactNode;
  coverDetails?: ReactNode;
  extraFields?: (actions: ReactNode) => ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  aiEnabled?: boolean;
  aiContentSource?: ContentMetadataSource;
  knowledgeTerms?: string[];
  onKnowledgeTermsChange?: (terms: string[]) => void;
  actions?: ReactNode;
  knowledgeDraft?: BookKnowledgeDraft;
  onKnowledgeChange?: (draft: BookKnowledgeDraft) => void;
  knowledgeAvailable?: boolean;
  knowledgeLoading?: boolean;
  knowledgeError?: string;
  onRetryKnowledge?: () => void;
  showPubliclyVisible?: boolean;
}) {
  const { t, locale } = useI18n();
  const formId = useId();
  const savingTerms = useIsMutating({ mutationKey: ["metadata-term-save"] }) > 0;
  const fields = useMemo(() => [
    ["title", t("metadata.edit.fields.title")],
    ["subtitle", t("metadata.edit.fields.subtitle")],
    ["authors", t("metadata.edit.fields.authors")],
    ["translators", t("metadata.edit.fields.translators")],
    ["publisher", t("metadata.edit.fields.publisher")],
    ["publishedDate", t("metadata.edit.fields.publishedDate")],
    ["language", t("metadata.edit.fields.language")],
    ["series", t("metadata.edit.fields.series")],
    ["seriesIndex", t("metadata.edit.fields.seriesIndex")],
  ] as const, [t]);
  const aiDraft = JSON.stringify({
    title: value.title,
    authors: value.authors,
    description: value.description,
    tags: value.tags,
  }, null, 2);
  const aiButton = aiEnabled ? (
    <AiAssistantButton
      source="METADATA_DRAFT"
      directAction="DESCRIPTION"
      label="AI"
      actionLabel={t("metadata.edit.aiActions.description")}
      disabled={disabled}
      draft={aiDraft}
      applyActions={["DESCRIPTION"]}
      onApply={(text) => onChange("description", text)}
    />
  ) : null;
  const tagSeparator = (tags: string) => tags.match(/[，,;；]/)?.[0] ?? (locale === "en" ? ", " : "，");
  const aiTagButton = aiEnabled ? (
    <BookContentSuggestionButton
      source={aiContentSource}
      mode="tags"
      value={parseTags(value.tags, locale)}
      onApply={(tags) => onChange("tags", tags.join(tagSeparator(value.tags)))}
      disabled={disabled || !aiContentSource}
      actionLabel={t("metadata.edit.aiActions.tags")}
    />
  ) : null;
  const renderField = (
    [key, label]: typeof fields[number],
    options: { hero?: boolean; multiline?: boolean; resizable?: boolean; sx?: Record<string, unknown> } = {},
  ) => key === "language"
    ? (
      <LanguageField
        key={key}
        value={value.language}
        disabled={disabled}
        onChange={(next) => onChange("language", next)}
        actions={aiEnabled ? (
          <BookContentSuggestionButton
            source={aiContentSource}
            mode="languages"
            value={parseLanguages(value.language)}
            onApply={(next) => onChange("language", serializeLanguages(next))}
            disabled={disabled}
          />
        ) : null}
      />
    )
    : key === "series"
      ? (
        <SeriesField
          key={key}
          value={value.series}
          disabled={disabled}
          onChange={(next) => onChange("series", next)}
          actions={aiEnabled ? (
            <BookContentSuggestionButton
              source={aiContentSource}
              mode="series"
              value={value.series ? [value.series] : []}
              onApply={(next) => onChange("series", next[0] ?? "")}
              disabled={disabled}
            />
          ) : null}
        />
      )
      : key === "publishedDate"
        ? <PublicationMonthField key={key} value={value.publishedDate} disabled={disabled} onChange={(next) => onChange("publishedDate", next)} />
        : (
          <TextField
            key={key}
            aria-label={label}
            label={options.hero ? undefined : label}
            placeholder={options.hero ? label : undefined}
            sx={options.sx}
            required={key === "title" || key === "authors"}
            multiline={options.multiline}
            resizable={options.resizable}
            minRows={options.multiline ? 1 : undefined}
            type={options.multiline ? undefined : key === "seriesIndex" ? "number" : "text"}
            value={value[key]}
            disabled={disabled}
            onChange={(event: React.ChangeEvent<HTMLInputElement>) => onChange(key, event.target.value)}
          />
        );
  const ratingField = (
    <FormControl key="rating">
      <InputLabel id={`${formId}-rating-label`}>{t("metadata.edit.fields.rating")}</InputLabel>
      <Box sx={{ display: "flex", alignItems: "center", minHeight: `${tokens.layout.controlHeight}px` }}>
        <Rate
          aria-labelledby={`${formId}-rating-label`}
          aria-label={t("metadata.edit.fields.rating")}
          count={5}
          allowClear
          disabled={disabled}
          value={value.rating ?? 0}
          onChange={(next) => onChange("rating", next)}
        />
      </Box>
    </FormControl>
  );
  const visibilityField = showPubliclyVisible ? (
    <FormControl key="publiclyVisible">
      <InputLabel>{t("metadata.edit.publiclyVisible")}</InputLabel>
      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "flex-start", minHeight: `${tokens.layout.controlHeight}px` }}>
        <Switch
          aria-label={t("metadata.edit.publiclyVisible")}
          checked={Boolean(value.publiclyVisible)}
          disabled={disabled}
          onChange={(_, checked) => onChange("publiclyVisible", checked)}
        />
      </Box>
    </FormControl>
  ) : null;
  const tagsField = (
    <Stack key="tags" spacing={1} sx={{ minWidth: 0 }}>
      <InputLabel htmlFor={`${formId}-tags`}>{t("metadata.edit.tagsLabel")}</InputLabel>
      <InputActionGroup>
        <Box sx={{ flex: "1 1 0", minWidth: 0 }}>
          <TagField id={`${formId}-tags`} value={value.tags} disabled={disabled} onChange={(next) => onChange("tags", next)} />
        </Box>
        {aiTagButton}
      </InputActionGroup>
    </Stack>
  );

  return (
    <Box className="bk-metadata-editor-form" sx={{ minWidth: 0 }}>
      <BookMetadataLayout coverUrl={coverUrl} coverAlt={coverAlt} coverActions={coverActions}>
        {coverDetails && (
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: `${tokens.spacing[2]}px`, justifyContent: { xs: "center", sm: "flex-start" } }}>
            {coverDetails}
          </Stack>
        )}
        <Stack sx={{ minWidth: 0, gap: `${tokens.spacing[2]}px` }}>
          {renderField(fields[0], { hero: true, multiline: true, resizable: false, sx: { "& .ant-input": { ...bookMetadataTitleSx, overflow: "hidden" } } })}
          {renderField(fields[1], { hero: true, sx: { "& .ant-input": { fontSize: tokens.typography.fontSize.body, lineHeight: tokens.typography.lineHeight.body } } })}
          {renderField(fields[2], { hero: true, sx: { "& .ant-input": { color: "text.secondary", fontSize: tokens.typography.fontSize.body, lineHeight: tokens.typography.lineHeight.body } } })}
        </Stack>
        <Divider />
        <Box component="section" aria-labelledby="metadata-editor-bibliography-title">
          <Typography id="metadata-editor-bibliography-title" variant="h5" component="h3" sx={{ mb: `${tokens.spacing[4]}px` }}>
            {t("metadata.edit.sectionBibliography")}
          </Typography>
          <Box sx={bookMetadataFieldsSx}>
            {fields.slice(3, 6).map((field) => renderField(field))}
            <BookIdentifiersField
              id={`${formId}-identifiers`}
              value={value.identifiers}
              disabled={disabled}
              onChange={(next) => onChange("identifiers", next)}
            />
            {fields.slice(6).map((field) => renderField(field))}
            {ratingField}
            {tagsField}
            {extraFields?.(null)}
            {visibilityField}
          </Box>
        </Box>
        {knowledgeAvailable && (
          <Box component="section" aria-labelledby="metadata-editor-knowledge-title">
            <KnowledgePointField
              id={`${formId}-knowledge`}
              sectionHeadingId="metadata-editor-knowledge-title"
              value={knowledgeDraft}
              onChange={onKnowledgeChange}
              source={aiContentSource}
              disabled={disabled}
              aiEnabled={aiEnabled}
              terms={knowledgeTerms}
              onTermsChange={onKnowledgeTermsChange}
              loading={knowledgeLoading}
              error={knowledgeError}
              onRetry={onRetryKnowledge}
            />
          </Box>
        )}
        <Box component="section" aria-labelledby="metadata-editor-description-title">
          <Stack spacing={1.5} sx={{ minWidth: 0 }}>
            <Typography id="metadata-editor-description-title" variant="h5" component="h3">
              {t("metadata.edit.sectionDescription")}
            </Typography>
            <InputActionGroup>
              <TextField
                aria-label={t("metadata.edit.sectionDescription")}
                slotProps={{ htmlInput: { id: `${formId}-description`, maxLength: 20000 } }}
                value={value.description}
                multiline
                resizable
                minRows={3}
                disabled={disabled}
                sx={{ flex: 1, minWidth: 0 }}
                onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => onChange("description", event.target.value)}
              />
              {aiButton}
            </InputActionGroup>
          </Stack>
        </Box>
        {children}
        {actions && (
          <Box component="fieldset" disabled={savingTerms} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
            <ActionToolbar>{actions}</ActionToolbar>
          </Box>
        )}
      </BookMetadataLayout>
    </Box>
  );
}
