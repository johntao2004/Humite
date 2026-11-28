import AntSelect from "antd/es/select";
import { useMemo, useState } from "react";
import type { MetadataTerm } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { getActiveLocale } from "../i18n/active-locale";
import { toLocaleLower } from "../i18n/format";
import type { AppLocale } from "../i18n/types";
import { useMetadataTerms } from "./useMetadataTerms";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";

const tagKey = (tag: string, locale: AppLocale = getActiveLocale()) => toLocaleLower(tag.normalize("NFKC").trim(), locale);

export function parseTags(value: string, locale: AppLocale = getActiveLocale()): string[] {
  const unique = new Map<string, string>();
  for (const piece of value.split(/[，,;；\r\n]+/)) {
    const tag = piece.normalize("NFKC").trim();
    const key = tagKey(tag, locale);
    if (tag && !unique.has(key)) unique.set(key, tag);
  }
  return [...unique.values()];
}

function optionFor(term: MetadataTerm) {
  return { value: term.value, label: term.label, searchText: [term.value, term.label].join(" ") };
}

/** Shared, server-backed tags with legacy string serialization. */
export function TagField({ id, value, onChange, disabled }: {
  id?: string;
  value: string;
  onChange: (serialized: string) => void;
  disabled?: boolean;
}) {
  const { t, locale } = useI18n();
  const tags = useMemo(() => parseTags(value, locale), [locale, value]);
  const separator = value.match(/[，,;；]/)?.[0] ?? (locale === "en" ? ", " : "，");
  const [searchText, setSearchText] = useState("");
  const [pendingTags, setPendingTags] = useState<string[]>([]);
  const terms = useMetadataTerms("TAG", { enabled: !disabled });
  const sharedOptions = useMemo(() => {
    const seen = new Set<string>();
    return terms.options.map(optionFor).filter(option => {
      const key = tagKey(option.value, locale);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [locale, terms.options]);
  const selected = [...new Map([...tags, ...pendingTags].map(tag => [tagKey(tag, locale), tag])).values()];
  const options = [...sharedOptions, ...selected.filter(tag => !sharedOptions.some(option => tagKey(option.value, locale) === tagKey(tag, locale)))
    .map(tag => ({ value: tag, label: tag, searchText: tag }))];

  const update = (nextValues: string[]) => {
    setSearchText(""); terms.search("");
    const next = [...new Map(nextValues.map(item => {
      const normalized = item.normalize("NFKC").trim();
      return [tagKey(normalized, locale), normalized] as const;
    }).filter(([key, item]) => key && item)).values()];
    const existingKeys = new Set([...tags, ...sharedOptions.map(option => option.value)].map(tag => tagKey(tag, locale)));
    const additions = next.filter(tag => !existingKeys.has(tagKey(tag, locale)));
    if (additions.length === 0) {
      setPendingTags([]);
      setSearchText(""); terms.search("");
      onChange(next.join(separator));
      return;
    }

    setPendingTags(next);
    terms.commit(additions.map(tag => ({ value: tag, label: tag })), saved => {
      const savedByKey = new Map(saved.flatMap(term => [[tagKey(term.value, locale), term.value], [tagKey(term.label, locale), term.value]] as const));
      onChange(next.map(tag => savedByKey.get(tagKey(tag, locale)) ?? tag).join(separator));
      setPendingTags([]);
      setSearchText(""); terms.search("");
    });
  };

  return <>
    <AntSelect
      id={id}
      aria-label={t("metadata.terms.tagLabel")}
      className="bk-select"
      style={{ width: "100%" }}
      mode="tags"
      showSearch
      allowClear
      disabled={disabled || terms.isSaving}
      value={selected}
      options={options}
      placeholder={t("metadata.terms.tagPlaceholder")}
      filterOption={false}
      tokenSeparators={["，", ",", "；", ";", "\n", "\r"]}
      notFoundContent={terms.isLoading ? t("metadata.terms.tagSearching") : undefined}
      onSearch={search => { setSearchText(search); terms.search(search); }}
      onChange={(next: string[]) => update(Array.isArray(next) ? next : [])}
      searchValue={searchText}
    />
    {terms.error && <Alert severity="error" action={<Button onClick={terms.retry}>{t("metadata.terms.tagRetry")}</Button>}>{terms.error}</Alert>}
  </>;
}
