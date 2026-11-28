import { usePermissions } from "../auth/permissions";
// 编辑提供商配置及启用选择；自动保存与动态模型获取协同工作，已保存密钥仅显示配置状态。
// Edits provider configuration/selection with auto-save and dynamic model discovery; saved keys expose configured status only.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAutoSaveForm } from "../hooks/useAutoSaveForm";
import { Alert } from "@/ui/feedback";
import { _AntAlert } from "@/ui/antd";
import { Box } from "@/ui/primitives";
import { Button } from "@/ui/buttons";
import { Checkbox } from "@/ui/forms";
import { CircularProgress } from "@/ui/feedback";
import { FormControl } from "@/ui/primitives";
import { FormControlLabel } from "@/ui/primitives";
import { InputLabel } from "@/ui/primitives";
import { MenuItem } from "@/ui/primitives";
import { Select } from "@/ui/forms";
import { Stack } from "@/ui/primitives";
import { Switch } from "@/ui/forms";
import { TextField } from "@/ui/forms";
import { Typography } from "@/ui/primitives";
import { SectionHeader, PageContainer } from "../components/PageHeader";
import { api, request } from "../api/client";
import type { AiProviderModelOption, AiProviderSetting, AiProviderSettingInput, AiSettings, AiSettingsInput } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import type { AppLocale } from "../i18n/types";
import "./settings-page.css";

const customModelValue = "__custom__";

type AiDiscoveryHintKey = "empty" | "error";

type AiTestMessageState = {
  provider: string;
  model: string;
  seconds: string;
} | null;

type AiTestErrorState =
  | { kind: "fallback" }
  | { kind: "raw"; message: string }
  | null;

function isValidHttpUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

function normalizeOrigin(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return "";
  }
}

function isLocalProviderUrl(value: string): boolean {
  try {
    const { hostname } = new URL(value.trim());
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1" || hostname === "[::1]";
  } catch {
    return false;
  }
}

function validateAiDraft(
  draft: AiSettingsInput,
  selectedProviderId: string,
  maxCandidatesText: string,
  timeoutSecondsText: string,
  customMode: boolean,
  t: I18nContextValue["t"],
): { valid: boolean; maxCandidates: number; timeoutSeconds: number; error: string } {
  const trimmedCandidates = maxCandidatesText.trim();
  const maxCandidates = Number(trimmedCandidates);
  if (!trimmedCandidates || !Number.isInteger(maxCandidates) || maxCandidates < 1 || maxCandidates > 10) {
    return { valid: false, maxCandidates: draft.maxCandidates, timeoutSeconds: draft.timeoutSeconds, error: t("settings.ai.validation.invalidMaxCandidates") };
  }
  const trimmedTimeout = timeoutSecondsText.trim();
  const timeoutSeconds = Number(trimmedTimeout);
  if (!trimmedTimeout || !Number.isInteger(timeoutSeconds) || timeoutSeconds < 5 || timeoutSeconds > 120) {
    return { valid: false, maxCandidates, timeoutSeconds: draft.timeoutSeconds, error: t("settings.ai.validation.invalidTimeout") };
  }
  const active = draft.providers.find((p) => p.id === selectedProviderId) ?? draft.providers[0];
  if (active) {
    if (!active.label.trim()) {
      return { valid: false, maxCandidates, timeoutSeconds, error: t("settings.ai.validation.displayNameRequired") };
    }
    if (active.baseUrl.trim() && !isValidHttpUrl(active.baseUrl)) {
      return { valid: false, maxCandidates, timeoutSeconds, error: t("settings.ai.validation.invalidBaseUrl") };
    }
    if (customMode && !active.model.trim()) {
      return { valid: false, maxCandidates, timeoutSeconds, error: t("settings.ai.validation.customModelRequired") };
    }
  }
  return { valid: true, maxCandidates, timeoutSeconds, error: "" };
}

interface AiFormState {
  draft: AiSettingsInput;
  selectedProviderId: string;
  maxCandidatesText: string;
  timeoutSecondsText: string;
}

export function AiSettingsPage() {
  const { t, locale } = useI18n();
  const { can } = usePermissions();
  const queryClient = useQueryClient();
  const canEdit = can("settings.ai.edit");
  const query = useQuery({ queryKey: ["ai-settings", locale], queryFn: api.getAiSettings });
  const [customModeByProvider, setCustomModeByProvider] = useState<Record<string, boolean>>({});
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, { models: AiProviderModelOption[]; source: string; hintKey?: AiDiscoveryHintKey }>>({});
  const [loadingModels, setLoadingModels] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<AiTestMessageState>(null);
  const [testError, setTestError] = useState<AiTestErrorState>(null);
  const [crossLocaleResyncSeq, setCrossLocaleResyncSeq] = useState(0);

  const customModeRef = useRef<Record<string, boolean>>({});
  customModeRef.current = customModeByProvider;
  const modelTimerRef = useRef<number | undefined>(undefined);
  const modelFetchSeqRef = useRef(0);
  const lastModelFetchKeyRef = useRef("");
  const mountedRef = useRef(true);
  const inFlightSaveLocaleRef = useRef<AppLocale | null>(null);

  const initialForm = useMemo<AiFormState | null>(() => {
    if (!query.data) return null;
    return {
      draft: toDraft(query.data),
      selectedProviderId: query.data.providers.find((provider) => provider.enabled)?.id ?? query.data.providers[0]?.id ?? "",
      maxCandidatesText: String(query.data.maxCandidates),
      timeoutSecondsText: String(query.data.timeoutSeconds),
    };
  }, [query.data]);

  const {
    form,
    error: saveError,
    statusNode,
    update,
    flush,
    handleBlur,
  } = useAutoSaveForm<AiFormState, AiSettings>({
    initial: initialForm,
    canEdit,
    resyncOnInitialChange: false,
    resyncKey: `${locale}:${crossLocaleResyncSeq}`,
    validate: (state) =>
      validateAiDraft(
        state.draft,
        state.selectedProviderId,
        state.maxCandidatesText,
        state.timeoutSecondsText,
        Boolean(customModeRef.current[state.selectedProviderId]),
        t,
      ).error,
    save: (state) => {
      inFlightSaveLocaleRef.current = getActiveLocale();
      const check = validateAiDraft(
        state.draft,
        state.selectedProviderId,
        state.maxCandidatesText,
        state.timeoutSecondsText,
        Boolean(customModeRef.current[state.selectedProviderId]),
        t,
      );
      const providers = state.draft.providers.map((provider) => ({
        ...provider,
        enabled: provider.id === state.selectedProviderId,
      }));
      return api.updateAiSettings({
        ...state.draft,
        maxCandidates: check.maxCandidates,
        timeoutSeconds: check.timeoutSeconds,
        providers,
      });
    },
    mapSaved: (_saved, currentForm, snapshot) => {
      const clearedIds = new Set(snapshot.draft.providers.filter((p) => p.clearApiKey).map((p) => p.id));
      if (clearedIds.size === 0) return currentForm;
      return {
        ...currentForm,
        draft: {
          ...currentForm.draft,
          providers: currentForm.draft.providers.map((p) =>
            clearedIds.has(p.id) ? { ...p, apiKey: "", clearApiKey: false } : p,
          ),
        },
      };
    },
    onSaved: (next) => {
      const requestLocale = inFlightSaveLocaleRef.current ?? locale;
      inFlightSaveLocaleRef.current = null;
      if (getActiveLocale() === requestLocale) {
        queryClient.setQueryData(["ai-settings", requestLocale], next);
        queryClient.removeQueries({
          queryKey: ["ai-settings"],
          predicate: (item) => item.queryKey[1] !== requestLocale,
        });
      } else {
        queryClient.removeQueries({
          queryKey: ["ai-settings"],
          predicate: (item) => item.queryKey[1] === requestLocale,
        });
        void queryClient.invalidateQueries({ queryKey: ["ai-settings"] }).then(() => {
          if (mountedRef.current) {
            setCrossLocaleResyncSeq((seq) => seq + 1);
          }
        });
      }
      void queryClient.invalidateQueries({ queryKey: ["ai-status"] });
    },
    onEdit: () => {
      setTestMessage(null);
      setTestError(null);
    },
    errorFallback: t("settings.ai.saveError"),
  });

  const clearModelTimer = useCallback(() => {
    if (modelTimerRef.current !== undefined) window.clearTimeout(modelTimerRef.current);
    modelTimerRef.current = undefined;
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearModelTimer();
    };
  }, [clearModelTimer]);

  const statuses = useMemo(
    () => new Map((query.data?.providers ?? []).map((provider) => [provider.id, provider])),
    [query.data],
  );

  const draft = form?.draft ?? null;
  const selectedProviderId = form?.selectedProviderId ?? "";
  const maxCandidatesText = form?.maxCandidatesText ?? "4";
  const timeoutSecondsText = form?.timeoutSecondsText ?? "20";

  const selectedProvider = draft?.providers.find((provider) => provider.id === selectedProviderId) ?? draft?.providers[0];
  const selectedStatus = selectedProvider ? statuses.get(selectedProvider.id) : undefined;
  const selectedHasSavedKey = Boolean(
    selectedProvider
    && selectedStatus?.apiKeyConfigured
    && !selectedProvider.clearApiKey
    && normalizeOrigin(selectedProvider.baseUrl) === normalizeOrigin(selectedStatus.baseUrl),
  );
  const selectedCanQueryModels = Boolean(
    selectedProvider
    && isValidHttpUrl(selectedProvider.baseUrl)
    && (Boolean(selectedProvider.apiKey?.trim()) || selectedHasSavedKey || isLocalProviderUrl(selectedProvider.baseUrl)),
  );
  const selectedModelFetchKey = selectedProvider
    ? `${selectedProvider.id}|${selectedProvider.type}|${selectedProvider.baseUrl.trim()}|${selectedProvider.apiKey?.trim() ?? ""}|${selectedHasSavedKey}`
    : "";

  const runModelDiscovery = useCallback(async (provider: AiProviderSettingInput, key: string) => {
    if (!key || lastModelFetchKeyRef.current === key) return;
    lastModelFetchKeyRef.current = key;
    const seq = ++modelFetchSeqRef.current;
    setLoadingModels(true);
    try {
      const response = await api.listAiProviderModels({
        id: provider.id,
        type: provider.type,
        baseUrl: provider.baseUrl.trim(),
        ...(provider.apiKey?.trim() ? { apiKey: provider.apiKey.trim() } : {}),
      });
      if (!mountedRef.current || seq !== modelFetchSeqRef.current) return;
      const models = response?.models ?? [];
      setModelsByProvider((current) => ({
        ...current,
        [provider.id]: {
          models,
          source: response?.source ?? "remote",
          hintKey: models.length === 0 ? "empty" : undefined,
        },
      }));
    } catch {
      if (!mountedRef.current || seq !== modelFetchSeqRef.current) return;
      setModelsByProvider((current) => ({
        ...current,
        [provider.id]: {
          models: [],
          source: "fallback",
          hintKey: "error",
        },
      }));
    } finally {
      if (mountedRef.current && seq === modelFetchSeqRef.current) {
        setLoadingModels(false);
      }
    }
  }, []);

  useEffect(() => {
    clearModelTimer();
    if (!selectedProvider || !selectedCanQueryModels || !selectedModelFetchKey) {
      setLoadingModels(false);
      return;
    }
    if (lastModelFetchKeyRef.current === selectedModelFetchKey) return;
    const isInitialOrProviderSwitch = !lastModelFetchKeyRef.current.startsWith(`${selectedProvider.id}|`);
    if (isInitialOrProviderSwitch) {
      void runModelDiscovery(selectedProvider, selectedModelFetchKey);
      return;
    }
    modelTimerRef.current = window.setTimeout(() => {
      modelTimerRef.current = undefined;
      void runModelDiscovery(selectedProvider, selectedModelFetchKey);
    }, 500);
    return clearModelTimer;
  }, [clearModelTimer, runModelDiscovery, selectedCanQueryModels, selectedModelFetchKey, selectedProvider]);

  const handleFieldBlur = () => {
    handleBlur();
    if (selectedProvider && selectedCanQueryModels && selectedModelFetchKey && lastModelFetchKeyRef.current !== selectedModelFetchKey) {
      clearModelTimer();
      void runModelDiscovery(selectedProvider, selectedModelFetchKey);
    }
  };

  if (query.isPending) return <PageContainer><Stack sx={{ minHeight: 260, alignItems: "center", justifyContent: "center" }}><CircularProgress /></Stack></PageContainer>;
  if (query.isError || !query.data) return <PageContainer><Alert severity="error">{t("settings.ai.loadError")}</Alert></PageContainer>;
  if (!draft) return <PageContainer><Stack sx={{ minHeight: 260, alignItems: "center", justifyContent: "center" }}><CircularProgress /></Stack></PageContainer>;

  const updateField = <K extends keyof AiSettingsInput>(key: K, value: AiSettingsInput[K], immediate: boolean) => {
    update(
      (prev) => ({ ...prev, draft: { ...prev.draft, [key]: value } }),
      { immediate },
    );
  };

  const updateProvider = (id: string, patch: Partial<AiProviderSettingInput>, immediate: boolean) => {
    update(
      (prev) => ({
        ...prev,
        draft: {
          ...prev.draft,
          providers: prev.draft.providers.map((provider) => (provider.id === id ? { ...provider, ...patch } : provider)),
        },
      }),
      { immediate },
    );
  };

  const modelDiscoveryState = selectedProvider ? modelsByProvider[selectedProvider.id] : undefined;
  const discoveryHint = !selectedProvider
    ? undefined
    : !selectedCanQueryModels
      ? t("settings.ai.provider.hintNeedCredentials")
      : modelDiscoveryState?.hintKey === "empty"
        ? t("settings.ai.provider.hintEmptyModels")
        : modelDiscoveryState?.hintKey === "error"
          ? t("settings.ai.provider.hintFetchFailed")
          : undefined;
  const testMessageText = testMessage ? t("settings.ai.provider.testSuccess", testMessage) : "";
  const testErrorText =
    testError === null
      ? ""
      : testError.kind === "raw"
        ? testError.message
        : t("settings.ai.provider.testFailed");

  return (
    <PageContainer>
      <Stack className="bk-settings-stack">
        {saveError && <_AntAlert type="error" role="alert" description={saveError} showIcon />}

        <SettingsPanel
          title={t("settings.ai.strategy.title")}
          description={t("settings.ai.strategy.description")}
          action={statusNode}
        >
          <div className="bk-settings-toggle-list">
            <div className="bk-settings-toggle-row">
              <SettingLabel
                title={t("settings.ai.strategy.enabledTitle")}
                description={t("settings.ai.strategy.enabledDesc")}
              />
              <Switch
                disabled={!canEdit}
                checked={draft.enabled}
                slotProps={{ input: { "aria-label": t("settings.ai.strategy.enabledTitle") } }}
                sx={{ flexShrink: 0 }}
                onChange={(_, checked) => updateField("enabled", checked, true)}
              />
            </div>
            <div className="bk-settings-toggle-row">
              <SettingLabel
                title={t("settings.ai.strategy.autoMatchTitle")}
                description={t("settings.ai.strategy.autoMatchDesc")}
              />
              <Switch
                checked={draft.autoMatch}
                disabled={!draft.enabled || !canEdit}
                slotProps={{ input: { "aria-label": t("settings.ai.strategy.autoMatchTitle") } }}
                sx={{ flexShrink: 0 }}
                onChange={(_, checked) => updateField("autoMatch", checked, true)}
              />
            </div>
          </div>
          <div className="bk-settings-field-grid">
            <TextField
              fullWidth
              label={t("settings.ai.strategy.maxCandidatesLabel")}
              type="number"
              disabled={!canEdit}
              value={maxCandidatesText}
              slotProps={{ htmlInput: { min: 1, max: 10 } }}
              onChange={(event) => {
                const nextMax = event.target.value;
                update((prev) => {
                  const check = validateAiDraft(
                    prev.draft,
                    prev.selectedProviderId,
                    nextMax,
                    prev.timeoutSecondsText,
                    Boolean(customModeRef.current[prev.selectedProviderId]),
                    t,
                  );
                  return {
                    ...prev,
                    maxCandidatesText: nextMax,
                    draft: check.valid ? { ...prev.draft, maxCandidates: check.maxCandidates } : prev.draft,
                  };
                });
              }}
              onBlur={handleFieldBlur}
            />
            <TextField
              fullWidth
              label={t("settings.ai.strategy.timeoutLabel")}
              type="number"
              disabled={!canEdit}
              value={timeoutSecondsText}
              slotProps={{ htmlInput: { min: 5, max: 120 } }}
              onChange={(event) => {
                const nextTimeout = event.target.value;
                update((prev) => {
                  const check = validateAiDraft(
                    prev.draft,
                    prev.selectedProviderId,
                    prev.maxCandidatesText,
                    nextTimeout,
                    Boolean(customModeRef.current[prev.selectedProviderId]),
                    t,
                  );
                  return {
                    ...prev,
                    timeoutSecondsText: nextTimeout,
                    draft: check.valid ? { ...prev.draft, timeoutSeconds: check.timeoutSeconds } : prev.draft,
                  };
                });
              }}
              onBlur={handleFieldBlur}
            />
          </div>
        </SettingsPanel>

        <SettingsPanel
          title={t("settings.ai.provider.title")}
          description={t("settings.ai.provider.description")}
          action={
            <Button
              disabled={testing || !canEdit}
              onClick={async () => {
                setTesting(true);
                setTestError(null);
                setTestMessage(null);
                try {
                  await flush();
                  const result = await request<{ provider: string; model: string; elapsedMs: number }>(
                    "/ai/test",
                    { method: "POST" },
                    { timeoutMs: 150000 },
                  );
                  setTestMessage({
                    provider: result.provider,
                    model: result.model,
                    seconds: (result.elapsedMs / 1000).toFixed(1),
                  });
                } catch (reason) {
                  setTestError(
                    reason instanceof Error && reason.message
                      ? { kind: "raw", message: reason.message }
                      : { kind: "fallback" },
                  );
                } finally {
                  setTesting(false);
                }
              }}
            >
              {testing ? t("settings.ai.provider.testingButton") : t("settings.ai.provider.testButton")}
            </Button>
          }
        >
          <Stack spacing={2} sx={{ width: "100%", maxWidth: "none" }}>
            <div className="bk-settings-field-grid">
              <FormControl fullWidth>
                <InputLabel id="ai-provider-select-label">{t("settings.ai.provider.selectLabel")}</InputLabel>
                <Select
                  labelId="ai-provider-select-label"
                  label={t("settings.ai.provider.selectLabel")}
                  value={selectedProvider?.id ?? ""}
                  disabled={!canEdit}
                  onChange={(event: { target: { value: string } }) => {
                    const nextId = event.target.value;
                    update(
                      (prev) => ({
                        ...prev,
                        selectedProviderId: nextId,
                        draft: {
                          ...prev.draft,
                          providers: prev.draft.providers.map((provider) => ({ ...provider, enabled: provider.id === nextId })),
                        },
                      }),
                      { immediate: true },
                    );
                  }}
                >
                  {draft.providers.map((provider) => <MenuItem key={provider.id} value={provider.id}>{provider.label}</MenuItem>)}
                </Select>
              </FormControl>
              {selectedProvider && (
                <TextField
                  fullWidth
                  label={t("settings.ai.provider.displayNameLabel")}
                  value={selectedProvider.label}
                  disabled={!canEdit}
                  onChange={(event) => updateProvider(selectedProvider.id, { label: event.target.value }, false)}
                  onBlur={handleFieldBlur}
                />
              )}
            </div>
            {selectedProvider && (
              <ProviderPanel
                key={selectedProvider.id}
                provider={selectedProvider}
                status={selectedStatus}
                disabled={!canEdit}
                liveModels={modelDiscoveryState?.models}
                loadingModels={loadingModels}
                discoveryHint={discoveryHint}
                customMode={Boolean(customModeByProvider[selectedProvider.id])}
                onSelectPreset={(model) => {
                  const nextCustom = { ...customModeRef.current, [selectedProvider.id]: false };
                  customModeRef.current = nextCustom;
                  setCustomModeByProvider(nextCustom);
                  updateProvider(selectedProvider.id, { model }, true);
                }}
                onEnterCustomMode={() => {
                  const nextCustom = { ...customModeRef.current, [selectedProvider.id]: true };
                  customModeRef.current = nextCustom;
                  setCustomModeByProvider(nextCustom);
                }}
                onChange={(patch, immediate) => updateProvider(selectedProvider.id, patch, immediate)}
                onBlur={handleFieldBlur}
              />
            )}
            {testMessageText && <_AntAlert type="success" description={testMessageText} showIcon />}
            {!saveError && testErrorText && <_AntAlert type="error" role="alert" description={testErrorText} showIcon />}
          </Stack>
        </SettingsPanel>
      </Stack>
    </PageContainer>
  );
}

function ProviderPanel({
  provider,
  status,
  disabled,
  liveModels,
  loadingModels,
  discoveryHint,
  customMode,
  onSelectPreset,
  onEnterCustomMode,
  onChange,
  onBlur,
}: {
  provider: AiProviderSettingInput;
  status?: AiProviderSetting;
  disabled: boolean;
  liveModels?: AiProviderModelOption[];
  loadingModels: boolean;
  discoveryHint?: string;
  customMode: boolean;
  onSelectPreset: (model: string) => void;
  onEnterCustomMode: () => void;
  onChange: (patch: Partial<AiProviderSettingInput>, immediate: boolean) => void;
  onBlur: () => void;
}) {
  const { t } = useI18n();
  return (
    <Stack spacing={2}>
      <div className="bk-settings-field-grid">
        <TextField
          fullWidth
          label={t("settings.ai.provider.baseUrlLabel")}
          value={provider.baseUrl}
          disabled={disabled}
          onChange={(event) => onChange({ baseUrl: event.target.value }, false)}
          onBlur={onBlur}
        />
        <TextField
          fullWidth
          type="password"
          label={t("settings.ai.provider.apiKeyLabel")}
          value={provider.apiKey ?? ""}
          disabled={disabled}
          onChange={(event) => onChange({ apiKey: event.target.value, clearApiKey: false }, false)}
          onBlur={onBlur}
          placeholder={status?.apiKeyConfigured ? t("settings.ai.provider.apiKeyPlaceholderConfigured") : t("settings.ai.provider.apiKeyPlaceholderEmpty")}
          helperText={status?.apiKeyConfigured ? t("settings.ai.provider.apiKeyHelperConfigured") : undefined}
          autoComplete="new-password"
        />
      </div>
      <ModelField
        provider={provider}
        disabled={disabled}
        liveModels={liveModels}
        loadingModels={loadingModels}
        discoveryHint={discoveryHint}
        customMode={customMode}
        onSelectPreset={onSelectPreset}
        onEnterCustomMode={onEnterCustomMode}
        onCustomModelChange={(model) => onChange({ model }, false)}
        onBlur={onBlur}
      />
      {status?.apiKeyConfigured && (
        <FormControlLabel
          control={
            <Checkbox
              checked={provider.clearApiKey}
              disabled={disabled}
              onChange={(event) => onChange({ clearApiKey: event.target.checked, apiKey: "" }, event.target.checked)}
            />
          }
          label={t("settings.ai.provider.clearApiKeyLabel")}
        />
      )}
    </Stack>
  );
}

function ModelField({
  provider,
  disabled,
  liveModels,
  loadingModels,
  discoveryHint,
  customMode,
  onSelectPreset,
  onEnterCustomMode,
  onCustomModelChange,
  onBlur,
}: {
  provider: AiProviderSettingInput;
  disabled: boolean;
  liveModels?: AiProviderModelOption[];
  loadingModels: boolean;
  discoveryHint?: string;
  customMode: boolean;
  onSelectPreset: (model: string) => void;
  onEnterCustomMode: () => void;
  onCustomModelChange: (model: string) => void;
  onBlur: () => void;
}) {
  const { t } = useI18n();
  const currentModel = provider.model.trim();
  const options = useMemo(() => {
    const seen = new Set<string>();
    const deduped: Array<{ value: string; label: string }> = [];
    for (const item of liveModels ?? []) {
      if (!item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      deduped.push({ value: item.id, label: item.label || item.id });
    }
    if (!customMode && currentModel && !seen.has(currentModel)) {
      deduped.unshift({ value: currentModel, label: currentModel });
    }
    return deduped;
  }, [currentModel, customMode, liveModels]);

  const selectValue = customMode ? customModelValue : (currentModel || undefined);

  return (
    <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
      <FormControl fullWidth>
        <InputLabel id={`ai-model-preset-${provider.id}`}>{t("settings.ai.provider.modelPresetLabel")}</InputLabel>
        <Select
          labelId={`ai-model-preset-${provider.id}`}
          label={t("settings.ai.provider.modelPresetLabel")}
          value={selectValue}
          disabled={disabled}
          placeholder={t("settings.ai.provider.modelPresetPlaceholder")}
          onChange={(event: { target: { value: string } }) => {
            if (event.target.value === customModelValue) {
              onEnterCustomMode();
              return;
            }
            onSelectPreset(event.target.value);
          }}
        >
          {options.map((preset) => <MenuItem key={preset.value} value={preset.value}>{preset.label}</MenuItem>)}
          <MenuItem value={customModelValue}>{t("settings.ai.provider.customModelOption")}</MenuItem>
        </Select>
      </FormControl>
      {loadingModels ? (
        <Stack direction="row" spacing={1} sx={{ alignItems: "center" }}>
          <CircularProgress size={14} />
          <Typography variant="caption" color="text.secondary">{t("settings.ai.provider.loadingModels")}</Typography>
        </Stack>
      ) : discoveryHint ? (
        <Typography variant="caption" color="text.secondary">{discoveryHint}</Typography>
      ) : null}
      {customMode && (
        <TextField
          fullWidth
          label={t("settings.ai.provider.customModelIdLabel")}
          value={provider.model}
          disabled={disabled}
          onChange={(event) => onCustomModelChange(event.target.value)}
          onBlur={onBlur}
        />
      )}
    </Stack>
  );
}

function SettingsPanel({ title, description, children, action }: { title: string; description: string; children: ReactNode; action?: ReactNode }) {
  return (
    <Stack spacing={2} className="bk-settings-card">
      <SectionHeader title={title} description={description} action={action} />
      {children}
    </Stack>
  );
}

function SettingLabel({ title, description }: { title: string; description: string }) {
  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography component="span" sx={{ display: "block", fontWeight: 700 }}>{title}</Typography>
      <Typography component="span" variant="body2" color="text.secondary">{description}</Typography>
    </Box>
  );
}

function toDraft(settings: AiSettings): AiSettingsInput {
  return {
    enabled: settings.enabled,
    autoMatch: settings.autoMatch,
    maxCandidates: settings.maxCandidates,
    timeoutSeconds: settings.timeoutSeconds,
    providers: settings.providers.map(({ id, label, type, enabled, baseUrl, model }) => ({
      id,
      label,
      type,
      enabled,
      baseUrl,
      model,
      apiKey: "",
      clearApiKey: false,
    })),
  };
}