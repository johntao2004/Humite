import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "../../api/client";
import { useAuth } from "../../auth/AuthContext";
import { usePermissions } from "../../auth/permissions";
import type {
  AppLocale,
  CurrentUpgradeJobResponse,
  SystemUpdateSettingsInput,
  SystemUpdateStatusView,
  UpgradeJobStatus,
} from "../../domain/types";
import { getActiveLocale } from "../../i18n/active-locale";
import { useI18n } from "../../i18n/I18nContext";

export const systemUpdatesKeys = {
  statusRoot: ["system-updates", "status"] as const,
  status: (locale: AppLocale) => ["system-updates", "status", locale] as const,
  currentUpgradeRoot: ["system-updates", "upgrade-current"] as const,
  currentUpgrade: (locale: AppLocale) => ["system-updates", "upgrade-current", locale] as const,
  localDismissed: (userId: string) => ["system-updates", "local-dismissed", userId] as const,
};

export function invalidateActiveSystemUpdateQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  activeLocale: AppLocale,
  targets: { status?: boolean; currentUpgrade?: boolean } = { status: true },
) {
  if (targets.status) {
    queryClient.removeQueries({
      queryKey: systemUpdatesKeys.statusRoot,
      predicate: (query) => query.queryKey[2] !== activeLocale,
    });
    void queryClient.invalidateQueries({ queryKey: systemUpdatesKeys.status(activeLocale) });
  }
  if (targets.currentUpgrade) {
    queryClient.removeQueries({
      queryKey: systemUpdatesKeys.currentUpgradeRoot,
      predicate: (query) => query.queryKey[2] !== activeLocale,
    });
    void queryClient.invalidateQueries({ queryKey: systemUpdatesKeys.currentUpgrade(activeLocale) });
  }
}

const ACTIVE_UPGRADE_STATUSES = new Set<UpgradeJobStatus>([
  "PENDING",
  "CHECKING",
  "PULLING",
  "APPLYING",
  "RESTARTING",
]);

export function isActiveUpgradeStatus(status?: UpgradeJobStatus | null): boolean {
  return Boolean(status && ACTIVE_UPGRADE_STATUSES.has(status));
}

function localDismissStorageKey(userId?: string | null): string {
  return `humite-dismissed-update:${userId ?? "admin"}`;
}

function readLocalDismissedTag(userId?: string | null): string | null {
  try {
    return sessionStorage.getItem(localDismissStorageKey(userId));
  } catch {
    return null;
  }
}

export function useLocalDismissedUpdateTag(userId?: string | null) {
  const queryClient = useQueryClient();
  const key = systemUpdatesKeys.localDismissed(userId ?? "admin");
  const query = useQuery<string | null>({
    queryKey: key,
    queryFn: () => readLocalDismissedTag(userId),
    staleTime: Infinity,
    initialData: () => readLocalDismissedTag(userId),
  });

  const setDismissedTag = useCallback(
    (tagName: string) => {
      try {
        sessionStorage.setItem(localDismissStorageKey(userId), tagName);
      } catch {
        // Ignore blocked sessionStorage in restricted browser modes.
      }
      queryClient.setQueryData<string | null>(key, tagName);
    },
    [key, queryClient, userId],
  );

  return {
    localDismissedTag: query.data ?? null,
    setLocalDismissedTag: setDismissedTag,
  };
}

export function useSystemUpdatesAccess() {
  const { user } = useAuth();
  const { can } = usePermissions();
  const canView = Boolean(
    user && (user.role === "OWNER" || user.role === "ADMIN") && can("settings.updates.view"),
  );
  const canManage = Boolean(canView && can("settings.updates.manage"));
  return { user, canView, canManage };
}

export function isSystemUpdateBannerVisible(
  status: SystemUpdateStatusView | undefined,
  canView: boolean,
  localDismissedTag?: string | null,
): boolean {
  if (!canView || !status?.updateAvailable || !status.latestRelease) return false;
  const tagName = status.latestRelease.tagName;
  if (status.dismissedTag === tagName) return false;
  if (localDismissedTag && localDismissedTag === tagName) return false;
  return true;
}

function syncStatusMutationCache(
  queryClient: ReturnType<typeof useQueryClient>,
  next: SystemUpdateStatusView,
  requestLocale: AppLocale,
) {
  queryClient.setQueryData(systemUpdatesKeys.status(requestLocale), next);
  queryClient.removeQueries({
    queryKey: systemUpdatesKeys.statusRoot,
    predicate: (query) => query.queryKey[2] !== requestLocale,
  });
}

export function useSystemUpdateStatusQuery() {
  const { locale } = useI18n();
  const { user, canView, canManage } = useSystemUpdatesAccess();
  const query = useQuery({
    queryKey: systemUpdatesKeys.status(locale),
    queryFn: ({ signal }) => api.getSystemUpdateStatus(signal),
    enabled: canView,
    staleTime: 60_000,
    retry: false,
  });
  return { ...query, user, canView, canManage };
}

export function useCurrentSystemUpgradeQuery(enabled: boolean, shouldPoll: boolean) {
  const { locale } = useI18n();
  const { canView } = useSystemUpdatesAccess();
  return useQuery({
    queryKey: systemUpdatesKeys.currentUpgrade(locale),
    queryFn: ({ signal }) => api.getCurrentSystemUpgrade(signal),
    enabled: canView && enabled,
    retry: false,
    refetchInterval: shouldPoll ? 1500 : false,
  });
}

export function useCheckSystemUpdatesMutation() {
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  return useMutation({
    mutationFn: () => api.checkSystemUpdates(),
    onMutate: () => ({ requestLocale: getActiveLocale() }),
    onSuccess: (next, _variables, context) => {
      syncStatusMutationCache(queryClient, next, context?.requestLocale ?? locale);
    },
  });
}

export function useSaveSystemUpdateSettingsMutation() {
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  return useMutation({
    mutationFn: (input: SystemUpdateSettingsInput) => api.updateSystemUpdateSettings(input),
    onMutate: () => ({ requestLocale: getActiveLocale() }),
    onSuccess: (next, _variables, context) => {
      syncStatusMutationCache(queryClient, next, context?.requestLocale ?? locale);
    },
  });
}

export function useDismissSystemUpdateMutation() {
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  return useMutation({
    mutationFn: (tagName: string) => api.dismissSystemUpdate(tagName),
    onMutate: () => ({ requestLocale: getActiveLocale() }),
    onSuccess: (next, _variables, context) => {
      syncStatusMutationCache(queryClient, next, context?.requestLocale ?? locale);
    },
  });
}

export function useTriggerSystemUpgradeMutation() {
  const queryClient = useQueryClient();
  const { locale } = useI18n();
  return useMutation({
    mutationFn: (targetTag?: string) => api.triggerSystemUpgrade(targetTag),
    onMutate: () => ({ requestLocale: getActiveLocale() }),
    onSuccess: (job, _variables, context) => {
      const requestLocale = context?.requestLocale ?? locale;
      queryClient.setQueryData<CurrentUpgradeJobResponse>(systemUpdatesKeys.currentUpgrade(requestLocale), { job });
      queryClient.removeQueries({
        queryKey: systemUpdatesKeys.currentUpgradeRoot,
        predicate: (query) => query.queryKey[2] !== requestLocale,
      });
      invalidateActiveSystemUpdateQueries(queryClient, requestLocale, { status: true });
    },
  });
}
