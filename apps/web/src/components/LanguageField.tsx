import AntSelect from "antd/es/select";
import { useId, useMemo, useState, type ReactNode } from "react";
import type { MetadataTerm } from "../domain/types";
import { getLanguageOptions, languageOption, parseLanguages, serializeLanguages } from "../domain/languages";
import { useI18n } from "../i18n/I18nContext";
import { toLocaleLower } from "../i18n/format";
import { translate } from "../i18n/messages";
import type { AppLocale } from "../i18n/types";
import { useMetadataTerms } from "./useMetadataTerms";
import { Button } from "../ui/buttons";
import { Alert } from "../ui/feedback";
import { InputActionGroup } from "../ui/forms";
import { Box, InputLabel, Stack } from "../ui/primitives";

const CANONICAL_ISO_LANGUAGE_TAG = /^[a-z]{2,3}(?:-[a-z0-9]{1,8})*$/i;

const valueKey = (value: string, locale: AppLocale) => toLocaleLower(
  parseLanguages(value)[0]?.normalize("NFKC").trim() ?? value.normalize("NFKC").trim(),
  locale,
);

function termOption(term: MetadataTerm, locale: AppLocale) {
  const value = parseLanguages(term.value)[0] ?? term.value.normalize("NFKC").trim();
  if (value && CANONICAL_ISO_LANGUAGE_TAG.test(value) && !/^x-/i.test(value)) {
    const resolved = languageOption(value, undefined, locale);
    if (resolved.label !== translate(locale, "domain.languageUnknown")) {
      return {
        value,
        label: resolved.label,
        searchText: [...new Set([value, resolved.label, term.value, term.label])].join(" "),
      };
    }
  }
  const custom = languageOption(value, term.label, locale);
  return {
    value,
    label: custom.label,
    searchText: [term.value, term.label, custom.searchText].join(" "),
  };
}

export function LanguageField({ value, onChange, disabled, actions }: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  actions?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const id = useId();
  const [lengthError, setLengthError] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [pendingValues, setPendingValues] = useState<string[]>([]);
  const terms = useMetadataTerms("LANGUAGE", { enabled: !disabled });
  const builtInLanguageOptions = useMemo(() => getLanguageOptions(locale), [locale]);
  const availableOptionValues = useMemo(
    () => new Set(builtInLanguageOptions.map(option => option.value)),
    [builtInLanguageOptions],
  );
  const selectedValues = useMemo(() => parseLanguages(value), [value]);
  const sharedOptions = useMemo(() => {
    const seen = new Set(availableOptionValues);
    return terms.options.map(term => termOption(term, locale)).filter(option => {
      const key = valueKey(option.value, locale);
      if (!option.value || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [availableOptionValues, locale, terms.options]);
  const selectedOptions = selectedValues.filter(selected =>
    !availableOptionValues.has(selected) && !sharedOptions.some(option => valueKey(option.value, locale) === valueKey(selected, locale)))
    .map(selected => languageOption(selected, undefined, locale));
  const query = toLocaleLower(searchText.normalize("NFKC").trim(), locale);
  const builtInOptions = query
    ? builtInLanguageOptions.filter(option => toLocaleLower(option.searchText.normalize("NFKC"), locale).includes(query))
    : builtInLanguageOptions;
  const options = [...builtInOptions, ...sharedOptions, ...selectedOptions].map(option => ({
    ...option,
    // Tags mode must recognize aliases as existing options instead of offering
    // a second, untranslated tag such as English or zho.
    searchAlias: query && valueKey(option.value, locale) === valueKey(searchText, locale) ? searchText : undefined,
  }));
  const savedTermValue = (input: string, saved: MetadataTerm[]) => {
    const key = valueKey(input, locale);
    return saved.find(term => valueKey(term.value, locale) === key || valueKey(term.label, locale) === key)?.value ?? input;
  };

  const update = (nextValues: string[]) => {
    let serialized: string;
    try {
      serialized = serializeLanguages(nextValues);
    } catch (error) {
      if (error instanceof RangeError) setLengthError(true);
      else throw error;
      return;
    }
    setLengthError(false);
    const knownValues = new Set([
      ...availableOptionValues,
      ...sharedOptions.map(option => valueKey(option.value, locale)),
      ...selectedValues.map(selected => valueKey(selected, locale)),
    ]);
    const additions = [...new Map(nextValues.map(item => [valueKey(item, locale), item])).values()]
      .filter(item => !knownValues.has(valueKey(item, locale)));
    if (additions.length === 0) {
      setPendingValues([]);
      setSearchText(""); terms.search("");
      onChange(serialized);
      return;
    }

    setPendingValues(additions);
    terms.commit(additions.map(item => ({ value: item, label: item })), saved => {
      try {
        const values = nextValues.map(item => savedTermValue(item, saved));
        onChange(serializeLanguages(values));
        setPendingValues([]); setSearchText(""); terms.search("");
        setLengthError(false);
      } catch (error) {
        if (error instanceof RangeError) setLengthError(true);
        else throw error;
      }
    });
  };

  const control = <AntSelect
    id={id}
    aria-label={t("metadata.languageField.label")}
    className="bk-select"
    style={{ width: "100%" }}
    mode="tags"
    showSearch={{ filterOption: false, optionFilterProp: ["value", "label", "searchAlias"] }}
    allowClear
    disabled={disabled || terms.isSaving}
    value={[...new Set([...selectedValues, ...pendingValues])].map(item => {
      const option = sharedOptions.find(shared => valueKey(shared.value, locale) === valueKey(item, locale));
      return option?.value ?? item;
    })}
    options={options}
    placeholder={t("metadata.languageField.placeholder")}
    tokenSeparators={[",", "，", ";", "；", "\n", "\r"]}
    notFoundContent={terms.isLoading ? t("metadata.languageField.searching") : undefined}
    onSearch={search => { setSearchText(search); terms.search(search); }}
    onChange={(nextValues: string[]) => update(Array.isArray(nextValues) ? nextValues : [])}
    aria-invalid={lengthError || undefined}
    aria-describedby={lengthError ? `${id}-length-error` : undefined}
  />;

  return <Stack spacing={1} sx={{ minWidth: 0 }}>
    <InputLabel htmlFor={id}>{t("metadata.languageField.label")}</InputLabel>
    {actions ? <InputActionGroup><Box sx={{ flex: "1 1 0", minWidth: 0 }}>{control}</Box>{actions}</InputActionGroup> : control}
    {lengthError && <span id={`${id}-length-error`} role="status" className="bk-field-helper">{t("metadata.languageField.tooManySelected")}</span>}
    {terms.error && <Alert severity="error" action={<Button onClick={terms.retry}>{t("metadata.languageField.retryShared")}</Button>}>{terms.error}</Alert>}
  </Stack>;
}
