// 确认框挂载在共享主题内，继承实时配色、圆角和本地化。
// Mount confirmations inside the shared theme to inherit live colors, radii and locale.
import AntModal from "antd/es/modal";
import { createContext, useContext, useEffect, useMemo, useRef, type PropsWithChildren } from "react";
import { useI18n, type I18nContextValue } from "../i18n/I18nContext";
import type { AppLocale } from "../i18n/types";

type RawConfirmationApi = ReturnType<typeof AntModal.useModal>[0];
type ConfirmationModalConfig = Parameters<RawConfirmationApi["confirm"]>[0];
type ConfirmationModalInstance = ReturnType<RawConfirmationApi["confirm"]>;

export interface ConfirmationI18n {
  locale: AppLocale;
  t: I18nContextValue["t"];
}

export type ConfirmationConfig =
  | ConfirmationModalConfig
  | ((i18n: ConfirmationI18n) => ConfirmationModalConfig);

type ConfirmationMethod = (config: ConfirmationConfig) => ConfirmationModalInstance;

export type ConfirmationApi = Omit<
  RawConfirmationApi,
  "confirm" | "info" | "success" | "warning" | "error"
> & {
  confirm: ConfirmationMethod;
  info: ConfirmationMethod;
  success: ConfirmationMethod;
  warning: ConfirmationMethod;
  error: ConfirmationMethod;
};

const ConfirmationContext = createContext<ConfirmationApi | null>(null);

interface ActiveModalEntry {
  instance: ConfirmationModalInstance;
  rawConfig: ConfirmationConfig;
  wrappedAfterClose: () => void;
  latestAfterClose?: () => void;
}

export function ConfirmationProvider({ children }: PropsWithChildren) {
  const [modal, holder] = AntModal.useModal();
  const { locale, t } = useI18n();
  const i18nRef = useRef<ConfirmationI18n>({ locale, t });
  i18nRef.current = { locale, t };
  const activeModalsRef = useRef(new Map<number, ActiveModalEntry>());
  const nextIdRef = useRef(0);

  useEffect(() => {
    const currentI18n: ConfirmationI18n = { locale, t };
    for (const entry of activeModalsRef.current.values()) {
      if (typeof entry.rawConfig !== "function") continue;
      const nextConfig = entry.rawConfig(currentI18n);
      entry.latestAfterClose = nextConfig.afterClose;
      entry.instance.update({
        centered: true,
        transitionName: "",
        maskTransitionName: "",
        ...nextConfig,
        afterClose: entry.wrappedAfterClose,
      });
    }
  }, [locale, t]);

  useEffect(() => {
    const activeModals = activeModalsRef.current;
    return () => {
      activeModals.clear();
    };
  }, []);

  const api = useMemo<ConfirmationApi>(() => {
    const openWith = (
      method: RawConfirmationApi["confirm"],
      rawConfig: ConfirmationConfig,
    ): ConfirmationModalInstance => {
      const id = ++nextIdRef.current;
      const openI18n = i18nRef.current;
      const resolved = typeof rawConfig === "function" ? rawConfig(openI18n) : rawConfig;
      const wrappedAfterClose = () => {
        const entry = activeModalsRef.current.get(id);
        activeModalsRef.current.delete(id);
        entry?.latestAfterClose?.();
      };
      const instance = method({
        centered: true,
        transitionName: "",
        maskTransitionName: "",
        ...resolved,
        afterClose: wrappedAfterClose,
      });
      activeModalsRef.current.set(id, {
        instance,
        rawConfig,
        wrappedAfterClose,
        latestAfterClose: resolved.afterClose,
      });
      return {
        ...instance,
        destroy: () => {
          activeModalsRef.current.delete(id);
          instance.destroy();
        },
      };
    };

    return {
      ...modal,
      confirm: config => openWith(modal.confirm, config),
      info: config => openWith(modal.info, config),
      success: config => openWith(modal.success, config),
      warning: config => openWith(modal.warning, config),
      error: config => openWith(modal.error, config),
    };
  }, [modal]);

  return <ConfirmationContext.Provider value={api}>{children}{holder}</ConfirmationContext.Provider>;
}

export function useConfirmation() {
  const modal = useContext(ConfirmationContext);
  if (!modal) throw new Error("ConfirmationProvider is required.");
  return modal;
}
