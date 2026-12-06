import { usePermissions } from "../auth/permissions";
// 协调字体登记、文件上传及启用状态，上传完成前不把条目视作可用字体。
// Coordinates font registration, binary upload and enablement without treating incomplete uploads as usable fonts.
import { EmptyState } from "../ui/empty-state";
import { PageContainer, SectionHeader } from "../components/PageHeader";
import { Alert } from "@/ui/feedback";
import { CircularProgress } from "@/ui/feedback";
import { CloudUploadOutlined } from "@/ui/icons";
import { FormControl } from "@/ui/primitives";
import { InputLabel } from "@/ui/primitives";
import { MenuItem } from "@/ui/primitives";
import { Select } from "@/ui/forms";
import { Snackbar } from "@/ui/primitives";
import { Stack } from "@/ui/primitives";
import { Switch } from "@/ui/forms";
import { TextField } from "@/ui/forms";
import { Typography } from "@/ui/primitives";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import { api } from "../api/client";
import { readerFontDisplayName, readerFontFamily } from "../components/readers/reader-fonts";
import type { ReaderFont } from "../domain/types";
import { useI18n } from "../i18n/I18nContext";
import type { MessageKey } from "../i18n/messages";
import "./settings-page.css";

type FontMessageState =
  | { kind: "key"; key: MessageKey }
  | { kind: "raw"; message: string }
  | null;

const allowedExtensions = new Set(["woff2", "woff", "ttf", "otf"]);
const cssFormatMap: Record<NonNullable<ReaderFont["format"]>, string> = {
  WOFF2: "woff2",
  WOFF: "woff",
  TTF: "truetype",
  OTF: "opentype",
};

function sanitizeCssValue(value: string): string {
  return value.replace(/["'\\{}();\r\n]/gu, "");
}

export function ReaderFontsPage() {
  const { t } = useI18n();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const fontsQuery = useQuery({ queryKey: ["reader-fonts", "admin"], queryFn: api.listReaderFontsForAdmin });
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [kind, setKind] = useState<ReaderFont["kind"]>("SERIF");
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<FontMessageState>(null);
  const [notice, setNotice] = useState<FontMessageState>(null);

  const fonts = fontsQuery.data ?? [];

  const upload = async (file: File) => {
    const extension = file.name.split(".").at(-1)?.toLowerCase() ?? "";
    if (!allowedExtensions.has(extension)) {
      if (inputRef.current) inputRef.current.value = "";
      setError({ kind: "key", key: "settings.fonts.validation.unsupportedFormat" });
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      if (inputRef.current) inputRef.current.value = "";
      setError({ kind: "key", key: "settings.fonts.validation.fileTooLarge" });
      return;
    }
    setBusy(true);
    setUploadProgress(0);
    setError(null);
    try {
      const created = await api.createReaderFont({
        displayName: displayName.trim() || file.name.replace(/\.[^.]+$/u, ""),
        kind,
        filename: file.name,
        sizeBytes: file.size,
      });
      await api.uploadReaderFontContent(created.id, file, setUploadProgress);
      await queryClient.invalidateQueries({ queryKey: ["reader-fonts", "admin"] });
      await queryClient.invalidateQueries({ queryKey: ["reader-fonts"] });
      setDisplayName("");
      setNotice({ kind: "key", key: "settings.fonts.uploadSuccess" });
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "errors.uploadFontFailed" },
      );
    } finally {
      if (inputRef.current) inputRef.current.value = "";
      setBusy(false);
    }
  };

  const toggle = async (font: ReaderFont) => {
    try {
      await api.setReaderFontStatus(font.id, font.status === "ENABLED" ? "DISABLED" : "ENABLED");
      await queryClient.invalidateQueries({ queryKey: ["reader-fonts", "admin"] });
      await queryClient.invalidateQueries({ queryKey: ["reader-fonts"] });
      setNotice({
        kind: "key",
        key: font.status === "ENABLED" ? "settings.fonts.disabledNotice" : "settings.fonts.enabledNotice",
      });
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? { kind: "raw", message: reason.message }
          : { kind: "key", key: "settings.fonts.toggleError" },
      );
    }
  };

  const errorMessage = error === null ? "" : error.kind === "raw" ? error.message : t(error.key);
  const noticeMessage = notice === null ? "" : notice.kind === "raw" ? notice.message : t(notice.key);
  const uploadDisabled = busy || !can("settings.fonts.edit");

  const handleDragEnter = (event: DragEvent<HTMLButtonElement>) => {
    if (uploadDisabled) return;
    event.preventDefault();
    setDragActive(true);
  };

  const handleDragOver = (event: DragEvent<HTMLButtonElement>) => {
    if (uploadDisabled) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (uploadDisabled) return;
    const file = event.dataTransfer?.files?.[0];
    if (file) void upload(file);
  };

  return (
    <PageContainer>
      {fonts
        .filter((font) => font.source === "CUSTOM" && font.contentUrl)
        .map((font) => (
          <style key={font.id}>
            {`@font-face { font-family: "${sanitizeCssValue(font.familyName)}"; src: url("${sanitizeCssValue(font.contentUrl ?? "")}") format("${font.format ? cssFormatMap[font.format] : "woff2"}"); font-display: swap; }`}
          </style>
        ))}

      <Stack className="bk-settings-stack">
        <Stack className="bk-settings-card" spacing={2}>
          <SectionHeader title={t("settings.fonts.uploadCardTitle")} />
          <input
            ref={inputRef}
            className="bk-visually-hidden"
            tabIndex={-1}
            aria-hidden="true"
            type="file"
            accept=".woff2,.woff,.ttf,.otf"
            onChange={(event: ChangeEvent<HTMLInputElement>) => {
              const file = event.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          <div className="bk-settings-field-grid">
            <TextField
              label={t("settings.fonts.displayNameLabel")}
              value={displayName}
              onChange={(event: ChangeEvent<HTMLInputElement>) => setDisplayName(event.target.value)}
              fullWidth
            />
            <FormControl fullWidth>
              <InputLabel id="reader-font-kind-label">{t("settings.fonts.kindLabel")}</InputLabel>
              <Select
                labelId="reader-font-kind-label"
                label={t("settings.fonts.kindLabel")}
                value={kind}
                onChange={(event: { target: { value: string } }) => setKind(event.target.value as ReaderFont["kind"])}
              >
                <MenuItem value="SERIF">{t("settings.fonts.kinds.SERIF")}</MenuItem>
                <MenuItem value="SANS">{t("settings.fonts.kinds.SANS")}</MenuItem>
              </Select>
            </FormControl>
            <button
              type="button"
              className={`bk-settings-field-full bk-font-upload-dropzone${dragActive ? " bk-font-upload-dropzone--active" : ""}`}
              disabled={uploadDisabled}
              onClick={() => inputRef.current?.click()}
              onDragEnter={handleDragEnter}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <span className="bk-font-upload-dropzone__icon" aria-hidden="true">
                {busy ? <CircularProgress size={24} color="inherit" /> : <CloudUploadOutlined fontSize="inherit" />}
              </span>
              <span className="bk-font-upload-dropzone__prompt">
                {busy
                  ? t("settings.fonts.uploadingProgress", { progress: uploadProgress })
                  : dragActive
                    ? t("settings.fonts.dropzoneActive")
                    : t("settings.fonts.dropzonePrompt")}
              </span>
              <span className="bk-font-upload-dropzone__hint">{t("settings.fonts.formatHint")}</span>
            </button>
          </div>
        </Stack>

        <Stack className="bk-settings-card" spacing={2}>
          <SectionHeader title={t("settings.fonts.installedCardTitle")} />
          {fontsQuery.isError && <Alert severity="error">{t("settings.fonts.loadError")}</Alert>}
          {fontsQuery.isSuccess && fonts.length === 0 && <EmptyState title={t("settings.fonts.emptyTitle")} />}
          {fonts.length > 0 && (
            <div className="bk-settings-toggle-list">
              {fonts.map((font) => {
                const fontDisplayName = readerFontDisplayName(font, t);
                return (
                  <Stack
                    key={font.id}
                    data-testid={`reader-font-card-${font.id}`}
                    direction="row"
                    spacing={2}
                    className="bk-settings-toggle-row"
                    sx={{
                      alignItems: "center",
                      justifyContent: "space-between",
                      minWidth: 0,
                      opacity: font.status === "ENABLED" ? 1 : 0.62,
                    }}
                  >
                    <Typography variant="h5" sx={{ fontFamily: readerFontFamily(font), minWidth: 0, overflowWrap: "anywhere" }}>
                      {fontDisplayName}
                    </Typography>
                    <Switch
                      checked={font.status === "ENABLED"}
                      onChange={() => void toggle(font)}
                      disabled={font.source === "PRESET" || !can("settings.fonts.edit")}
                      sx={{ flexShrink: 0 }}
                      slotProps={{
                        input: {
                          "aria-label": font.source === "PRESET"
                            ? t("settings.fonts.switchPresetAriaLabel", { name: fontDisplayName })
                            : font.status === "ENABLED"
                              ? t("settings.fonts.switchDisableAriaLabel", { name: fontDisplayName })
                              : t("settings.fonts.switchEnableAriaLabel", { name: fontDisplayName }),
                        },
                      }}
                    />
                  </Stack>
                );
              })}
            </div>
          )}
        </Stack>
      </Stack>
      <Snackbar open={Boolean(errorMessage)} autoHideDuration={5000} onClose={() => setError(null)}><Alert severity="error" onClose={() => setError(null)}>{errorMessage}</Alert></Snackbar>
      <Snackbar open={Boolean(noticeMessage)} autoHideDuration={3500} onClose={() => setNotice(null)} message={noticeMessage} />
    </PageContainer>
  );
}