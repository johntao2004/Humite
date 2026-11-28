// 统一设置表单的防抖自动保存、失焦与离页刷新、版本合并及空闲服务端同步逻辑。
// Centralizes debounced auto-save, blur/unload flushing, version-coalesced in-flight saves, and idle server resync.
import { createElement, useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { useI18n } from "../i18n/I18nContext";
import { Typography } from "../ui/primitives";

export type AutoSaveState = "idle" | "saving" | "saved" | "error";

export type FormUpdater<TForm> = TForm | ((current: TForm) => TForm);

export interface AutoSaveUpdateOptions {
  immediate?: boolean;
}

export interface UseAutoSaveFormBaseOptions<TForm, TSaved> {
  canEdit: boolean;
  validate?: (form: TForm) => string | undefined | null;
  save: (form: TForm) => Promise<TSaved>;
  onSaved?: (saved: TSaved) => void;
  mapSaved?: (saved: TSaved, currentForm: TForm, snapshot: TForm) => TForm;
  onEdit?: (nextForm: TForm) => void;
  debounceMs?: number;
  errorFallback?: string;
  resyncOnInitialChange?: boolean;
  resyncKey?: unknown;
  flushOnPageHide?: boolean;
}

export type UseAutoSaveFormOptions<TForm, TSaved = TForm> =
  UseAutoSaveFormBaseOptions<TForm, TSaved> & {
    initial: TForm | null | undefined;
  } & ([TSaved] extends [TForm]
    ? { mapSaved?: (saved: TSaved, currentForm: TForm, snapshot: TForm) => TForm }
    : { mapSaved: (saved: TSaved, currentForm: TForm, snapshot: TForm) => TForm });

export interface UseAutoSaveFormResult<TForm, TCurrentForm = TForm> {
  form: TCurrentForm;
  saveState: AutoSaveState;
  error: string;
  dirty: boolean;
  statusNode: ReactElement | undefined;
  update: (updater: FormUpdater<TForm>, options?: AutoSaveUpdateOptions) => void;
  flush: () => Promise<void>;
  handleBlur: () => void;
}

type AutoSaveErrorState =
  | { kind: "none" }
  | { kind: "validation"; message: string }
  | { kind: "fallback" }
  | { kind: "raw"; message: string };

const DEFAULT_DEBOUNCE_MS = 500;

function areValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    return left.every((item, index) => areValuesEqual(item, right[index]));
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  return leftKeys.every(
    (key) => Object.prototype.hasOwnProperty.call(rightRecord, key) && areValuesEqual(leftRecord[key], rightRecord[key]),
  );
}

export function AutoSaveStatus({ state }: { state: AutoSaveState }): ReactElement | null {
  const { t } = useI18n();
  if (state !== "saving" && state !== "saved") return null;
  return createElement(
    Typography,
    {
      role: "status",
      variant: "caption",
      color: "text.secondary",
      className: "bk-settings-save-status",
    },
    state === "saving" ? t("settings.autoSave.saving") : t("settings.autoSave.saved"),
  );
}

export function AutoSaveError({ error }: { error?: string }): ReactElement | null {
  if (!error) return null;
  return createElement(
    Typography,
    {
      role: "alert",
      variant: "body2",
      color: "error",
      className: "bk-settings-save-status bk-settings-save-status--error",
    },
    error,
  );
}

export function useAutoSaveForm<TForm, TSaved = TForm>(
  options: UseAutoSaveFormBaseOptions<TForm, TSaved> & {
    initial: TForm;
  } & ([TSaved] extends [TForm]
    ? { mapSaved?: (saved: TSaved, currentForm: TForm, snapshot: TForm) => TForm }
    : { mapSaved: (saved: TSaved, currentForm: TForm, snapshot: TForm) => TForm }),
): UseAutoSaveFormResult<TForm, TForm>;

export function useAutoSaveForm<TForm, TSaved = TForm>(
  options: UseAutoSaveFormOptions<TForm, TSaved>,
): UseAutoSaveFormResult<TForm, TForm | null>;

export function useAutoSaveForm<TForm, TSaved = TForm>(
  options: UseAutoSaveFormOptions<TForm, TSaved>,
): UseAutoSaveFormResult<TForm, TForm | null> {
  const { t } = useI18n();
  const {
    initial,
    canEdit,
    validate,
    save,
    onSaved,
    mapSaved,
    onEdit,
    debounceMs = DEFAULT_DEBOUNCE_MS,
    errorFallback,
    resyncOnInitialChange = true,
    resyncKey,
    flushOnPageHide = true,
  } = options;

  const initialValue = initial ?? null;

  const [form, setForm] = useState<TForm | null>(initialValue);
  const [saveState, setSaveState] = useState<AutoSaveState>("idle");
  const [errorState, setErrorState] = useState<AutoSaveErrorState>({ kind: "none" });
  const [dirty, setDirty] = useState(false);
  const [saveSettledSeq, setSaveSettledSeq] = useState(0);

  const formRef = useRef<TForm | null>(initialValue);
  const lastInitialRef = useRef<TForm | null | undefined>(initial);
  const lastResyncKeyRef = useRef<unknown>(resyncKey);
  const pendingResyncRef = useRef(false);
  const validRef = useRef(initialValue !== null ? !(validate?.(initialValue)) : true);
  const versionRef = useRef(0);
  const savedVersionRef = useRef(0);
  const draftSeqRef = useRef(0);
  const savedDraftSeqRef = useRef(0);
  const activeSaveRef = useRef<Promise<void> | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const mountedRef = useRef(true);

  const canEditRef = useRef(canEdit);
  canEditRef.current = canEdit;
  const initialRef = useRef(initial);
  initialRef.current = initial;
  const resyncKeyRef = useRef(resyncKey);
  resyncKeyRef.current = resyncKey;
  const validateRef = useRef(validate);
  validateRef.current = validate;
  const saveRef = useRef(save);
  saveRef.current = save;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const mapSavedRef = useRef(mapSaved);
  mapSavedRef.current = mapSaved;
  const onEditRef = useRef(onEdit);
  onEditRef.current = onEdit;
  const debounceMsRef = useRef(debounceMs);
  debounceMsRef.current = debounceMs;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== undefined) {
      window.clearTimeout(timerRef.current);
      timerRef.current = undefined;
    }
  }, []);

  useEffect(() => {
    if (initial == null) return;
    if (formRef.current === null) {
      lastInitialRef.current = initial;
      lastResyncKeyRef.current = resyncKey;
      pendingResyncRef.current = false;
      formRef.current = initial;
      validRef.current = !(validateRef.current?.(initial));
      setForm(initial);
      return;
    }
    const resyncKeyChanged = !Object.is(lastResyncKeyRef.current, resyncKey);
    if (resyncKeyChanged) {
      lastResyncKeyRef.current = resyncKey;
    }
    const initialChanged = !areValuesEqual(lastInitialRef.current, initial);
    lastInitialRef.current = initial;

    const shouldResync = resyncKeyChanged || (resyncOnInitialChange && initialChanged);
    if (activeSaveRef.current !== null) {
      if (shouldResync) {
        pendingResyncRef.current = true;
      }
      return;
    }
    if (!shouldResync && !pendingResyncRef.current) {
      return;
    }
    pendingResyncRef.current = false;
    if (
      savedVersionRef.current === versionRef.current
      && savedDraftSeqRef.current === draftSeqRef.current
    ) {
      validRef.current = !(validateRef.current?.(initial));
      if (!areValuesEqual(formRef.current, initial)) {
        formRef.current = initial;
        setForm(initial);
      }
    }
  }, [initial, resyncKey, resyncOnInitialChange, saveSettledSeq]);

  const flush = useCallback(async () => {
    clearTimer();
    if (!canEditRef.current || !validRef.current) return;
    while (savedVersionRef.current < versionRef.current && validRef.current) {
      if (!activeSaveRef.current) {
        const task = (async () => {
          while (savedVersionRef.current < versionRef.current && validRef.current) {
            const targetVersion = versionRef.current;
            const targetDraftSeq = draftSeqRef.current;
            const snapshot = formRef.current;
            if (snapshot === null) {
              savedVersionRef.current = targetVersion;
              savedDraftSeqRef.current = targetDraftSeq;
              continue;
            }
            if (mountedRef.current) {
              setSaveState("saving");
              setErrorState({ kind: "none" });
            }
            const saveOnSaved = onSavedRef.current;
            const saveResyncKey = resyncKeyRef.current;
            try {
              const saved = await saveRef.current(snapshot);
              savedVersionRef.current = targetVersion;
              savedDraftSeqRef.current = targetDraftSeq;
              saveOnSaved?.(saved);
              if (mountedRef.current && targetDraftSeq === draftSeqRef.current) {
                const resyncPending = pendingResyncRef.current || !Object.is(saveResyncKey, resyncKeyRef.current);
                if (resyncPending && initialRef.current != null) {
                  pendingResyncRef.current = true;
                } else {
                  const currentForm = formRef.current ?? snapshot;
                  const mapped = mapSavedRef.current
                    ? mapSavedRef.current(saved, currentForm, snapshot)
                    : (saved as unknown as TForm);
                  formRef.current = mapped;
                  setForm(mapped);
                }
                setDirty(false);
                setSaveState("saved");
              }
            } catch (reason) {
              if (targetVersion < versionRef.current) continue;
              if (mountedRef.current && targetDraftSeq === draftSeqRef.current) {
                setSaveState("error");
                setErrorState(
                  reason instanceof Error && reason.message
                    ? { kind: "raw", message: reason.message }
                    : { kind: "fallback" },
                );
              }
              throw reason;
            }
          }
        })();
        activeSaveRef.current = task;
        const clearActive = () => {
          if (activeSaveRef.current === task) {
            activeSaveRef.current = null;
            if (mountedRef.current) {
              setSaveSettledSeq((seq) => seq + 1);
            }
          }
        };
        void task.then(clearActive, clearActive);
      }
      await activeSaveRef.current;
    }
  }, [clearTimer]);

  useEffect(() => {
    mountedRef.current = true;
    const onPageHide = () => {
      if (canEditRef.current && validRef.current && savedVersionRef.current < versionRef.current) {
        void flush().catch(() => undefined);
      }
    };
    if (flushOnPageHide) {
      window.addEventListener("pagehide", onPageHide);
    }
    return () => {
      mountedRef.current = false;
      if (flushOnPageHide) {
        window.removeEventListener("pagehide", onPageHide);
      }
      clearTimer();
      if (canEditRef.current && validRef.current && savedVersionRef.current < versionRef.current) {
        void flush().catch(() => undefined);
      }
    };
  }, [clearTimer, flush, flushOnPageHide]);

  const update = useCallback((updater: FormUpdater<TForm>, updateOptions?: AutoSaveUpdateOptions) => {
    const current = formRef.current;
    if (current === null) return;
    const next = typeof updater === "function"
      ? (updater as (value: TForm) => TForm)(current)
      : updater;

    formRef.current = next;
    setForm(next);
    draftSeqRef.current += 1;
    pendingResyncRef.current = false;
    setDirty(true);
    onEditRef.current?.(next);
    clearTimer();

    const validationError = validateRef.current?.(next) ?? "";
    if (validationError) {
      validRef.current = false;
      setSaveState("error");
      setErrorState({ kind: "validation", message: validationError });
      return;
    }

    validRef.current = true;
    setErrorState({ kind: "none" });
    setSaveState((prev) => (prev === "error" ? "idle" : prev));
    versionRef.current += 1;
    if (!canEditRef.current) return;

    if (updateOptions?.immediate) {
      void flush().catch(() => undefined);
      return;
    }

    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined;
      void flush().catch(() => undefined);
    }, debounceMsRef.current);
  }, [clearTimer, flush]);

  const handleBlur = useCallback(() => {
    if (canEditRef.current && validRef.current && savedVersionRef.current < versionRef.current) {
      void flush().catch(() => undefined);
    }
  }, [flush]);

  const resolvedFallback = errorFallback !== undefined ? errorFallback : t("settings.autoSave.saveError");
  const error =
    errorState.kind === "none"
      ? ""
      : errorState.kind === "fallback"
        ? resolvedFallback
        : errorState.kind === "validation"
          ? (form !== null ? (validate?.(form) ?? "") : "") || errorState.message
          : errorState.message;

  const statusNode = saveState === "saving" || saveState === "saved"
    ? createElement(AutoSaveStatus, { state: saveState })
    : undefined;

  return {
    form,
    saveState,
    error,
    dirty,
    statusNode,
    update,
    flush,
    handleBlur,
  };
}
