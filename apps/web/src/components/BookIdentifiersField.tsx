import { useId, useRef } from "react";
import type { BookIdentifier } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import { Button, IconButton } from "../ui/buttons";
import { TextField } from "../ui/forms";
import { AddRounded, DeleteOutlineRounded } from "../ui/icons";
import { InputLabel, Stack, Typography } from "../ui/primitives";

const MAX_IDENTIFIERS = 30;

export function hasIncompleteIdentifier(entries: readonly BookIdentifier[]): boolean {
  return entries.some((entry) => Boolean(entry.type.trim()) !== Boolean(entry.value.trim()));
}

export function normalizeIdentifiers(entries: readonly BookIdentifier[]): BookIdentifier[] {
  return entries
    .map((entry) => ({ type: entry.type.trim(), value: entry.value.trim() }))
    .filter((entry) => entry.type.length > 0 && entry.value.length > 0)
    .slice(0, MAX_IDENTIFIERS);
}

export function BookIdentifiersField({
  id,
  value,
  onChange,
  disabled = false,
}: {
  id?: string;
  value: BookIdentifier[];
  onChange: (next: BookIdentifier[]) => void;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const labelId = `${fieldId}-label`;
  const rowKeysRef = useRef<string[]>([]);
  const nextRowSeq = useRef(0);

  while (rowKeysRef.current.length < value.length) {
    rowKeysRef.current.push(`${fieldId}-row-${nextRowSeq.current++}`);
  }
  if (rowKeysRef.current.length > value.length) {
    rowKeysRef.current.length = value.length;
  }

  const updateRow = (index: number, patch: Partial<BookIdentifier>) => {
    onChange(value.map((entry, itemIndex) => (itemIndex === index ? { ...entry, ...patch } : entry)));
  };

  const addRow = () => {
    if (disabled || value.length >= MAX_IDENTIFIERS) return;
    rowKeysRef.current.push(`${fieldId}-row-${nextRowSeq.current++}`);
    onChange([...value, { type: "", value: "" }]);
  };

  const removeRow = (index: number) => {
    if (disabled) return;
    rowKeysRef.current.splice(index, 1);
    onChange(value.filter((_, itemIndex) => itemIndex !== index));
  };

  const incomplete = hasIncompleteIdentifier(value);

  return (
    <Stack
      spacing={1.5}
      role="group"
      aria-labelledby={labelId}
      sx={{ gridColumn: "1 / -1", minWidth: 0 }}
    >
      <Stack direction="row" sx={{ alignItems: "center", justifyContent: "space-between", gap: 1 }}>
        <InputLabel id={labelId}>{t("metadata.edit.fields.identifiers")}</InputLabel>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddRounded />}
          disabled={disabled || value.length >= MAX_IDENTIFIERS}
          onClick={addRow}
        >
          {t("metadata.edit.fields.addIdentifier")}
        </Button>
      </Stack>
      {value.map((entry, index) => {
        const rowPartialError = Boolean(entry.type.trim()) !== Boolean(entry.value.trim());
        return (
          <Stack
            key={rowKeysRef.current[index]}
            direction={{ xs: "column", sm: "row" }}
            sx={{ gap: 1.5, alignItems: { sm: "center" } }}
          >
            <TextField
              aria-label={t("metadata.edit.fields.identifierType")}
              placeholder={t("metadata.edit.fields.identifierTypePlaceholder")}
              value={entry.type}
              disabled={disabled}
              error={rowPartialError}
              slotProps={{ htmlInput: { maxLength: 64 } }}
              sx={{ flex: { xs: "0 0 auto", sm: "0 1 180px" }, minWidth: 0 }}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateRow(index, { type: event.target.value })}
            />
            <TextField
              aria-label={t("metadata.edit.fields.identifierValue")}
              placeholder={t("metadata.edit.fields.identifierValuePlaceholder")}
              value={entry.value}
              disabled={disabled}
              error={rowPartialError}
              slotProps={{ htmlInput: { maxLength: 128 } }}
              sx={{ flex: { xs: "0 0 auto", sm: "1 1 200px" }, minWidth: 0 }}
              onChange={(event: React.ChangeEvent<HTMLInputElement>) => updateRow(index, { value: event.target.value })}
            />
            <IconButton
              aria-label={t("metadata.edit.fields.removeIdentifier")}
              disabled={disabled}
              onClick={() => removeRow(index)}
              sx={{ flexShrink: 0, alignSelf: { xs: "flex-end", sm: "center" } }}
            >
              <DeleteOutlineRounded />
            </IconButton>
          </Stack>
        );
      })}
      {incomplete && (
        <Typography variant="caption" color="error.main" role="alert">
          {t("metadata.edit.fields.identifierIncomplete")}
        </Typography>
      )}
    </Stack>
  );
}
