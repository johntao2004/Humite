import { useMemo, useState } from 'react';
import { TreeSelect } from '../ui/antd';
import { InputActionGroup } from '../ui/forms';
import { Box, InputLabel, Stack } from '../ui/primitives';
import { themaLabel, themaTree, type ThemaTreeNode } from '../domain/thema';
import { useI18n } from '../i18n/I18nContext';
import { translate } from '../i18n/messages';
import type { AppLocale } from '../i18n/types';
import { BookContentSuggestionButton, type ContentMetadataSource } from './BookContentSuggestionButton';

const cachedEditTree: Partial<Record<AppLocale, ThemaTreeNode[]>> = {};
const cachedFilterTree: Partial<Record<AppLocale, ThemaTreeNode[]>> = {};

function getEditTree(locale: AppLocale): ThemaTreeNode[] {
  if (!cachedEditTree[locale]) cachedEditTree[locale] = themaTree(false, locale);
  return cachedEditTree[locale]!;
}

function getFilterTree(locale: AppLocale): ThemaTreeNode[] {
  if (!cachedFilterTree[locale]) {
    cachedFilterTree[locale] = [
      {
        value: 'UNCLASSIFIED',
        title: translate(locale, 'metadata.thema.unclassified'),
        searchText: translate(locale, 'metadata.thema.unclassifiedSearch'),
        selectable: true,
        children: [],
      },
      ...themaTree(true, locale),
    ];
  }
  return cachedFilterTree[locale]!;
}

function selectedThemaNodes(codes: string[], locale: AppLocale): ThemaTreeNode[] {
  return codes.map((code) => ({
    value: code,
    title: code === 'UNCLASSIFIED' ? translate(locale, 'metadata.thema.unclassified') : themaLabel(code, locale),
    searchText: '',
    selectable: true,
    children: [],
  }));
}

export function ThemaSubjectField({ value, onChange, disabled, filter = false, contentSource }: {
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  filter?: boolean;
  contentSource?: ContentMetadataSource;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const treeData = useMemo(
    () => (open ? (filter ? getFilterTree(locale) : getEditTree(locale)) : selectedThemaNodes(value, locale)),
    [filter, locale, open, value],
  );
  return <Stack spacing={1} sx={{ minWidth: 0 }}>
    <InputLabel htmlFor={filter ? 'catalog-thema' : 'metadata-thema'}>{t('metadata.thema.label')}</InputLabel>
    {filter ? (
      <TreeSelect id="catalog-thema" aria-label={t('metadata.thema.label')} style={{ width: '100%' }}
        multiple={false} treeData={treeData} showSearch allowClear
        onOpenChange={setOpen} onFocus={() => setOpen(true)} onSearch={() => setOpen(true)}
        treeNodeFilterProp="searchText" disabled={disabled} placeholder={t('metadata.thema.allPlaceholder')}
        value={value[0]} onChange={(next: string | string[] | undefined) => onChange(next ? Array.isArray(next) ? next : [next] : [])} />
    ) : <InputActionGroup>
      <Box sx={{ flex: '1 1 0', minWidth: 0 }}>
        <TreeSelect id="metadata-thema" aria-label={t('metadata.thema.label')} style={{ width: '100%' }}
          multiple maxCount={4} treeData={treeData} showSearch allowClear
          onOpenChange={setOpen} onFocus={() => setOpen(true)} onSearch={() => setOpen(true)}
          treeNodeFilterProp="searchText" disabled={disabled} placeholder={t('metadata.thema.editPlaceholder')}
          value={value} onChange={(next: string | string[] | undefined) => onChange(next ? Array.isArray(next) ? next : [next] : [])} />
      </Box>
      <BookContentSuggestionButton source={contentSource} mode="subjects" value={value} onApply={onChange}
        disabled={disabled || !contentSource} actionLabel={t('metadata.thema.suggestAction')} />
    </InputActionGroup>}
  </Stack>;
}
