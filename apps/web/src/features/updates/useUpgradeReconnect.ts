import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiRequestError } from "../../api/client";
import type { AppLocale, SystemUpdateStatusView, UpgradeJobView } from "../../domain/types";
import {
  invalidateActiveSystemUpdateQueries,
  isActiveUpgradeStatus,
  useCurrentSystemUpgradeQuery,
} from "./useSystemUpdates";

function isTransientReconnectError(error: unknown): boolean {
  if (!(error instanceof ApiRequestError)) return true;
  return error.status === 502 || error.status === 503 || error.status === 504;
}

export interface UseUpgradeReconnectResult {
  currentJob: UpgradeJobView | null;
  currentJobActive: boolean;
  pollingActive: boolean;
  isPollError: boolean;
  reconnecting: boolean;
  reconnectedReady: boolean;
  reconnectTimedOut: boolean;
  resetReconnectState: () => void;
  markUpgradeStarted: () => void;
  syncActivePolling: () => void;
}

export function useUpgradeReconnect(params: {
  canView: boolean;
  status: SystemUpdateStatusView | undefined;
  locale: AppLocale;
}): UseUpgradeReconnectResult {
  const { canView, status, locale } = params;
  const queryClient = useQueryClient();

  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectedReady, setReconnectedReady] = useState(false);
  const [reconnectTimedOut, setReconnectTimedOut] = useState(false);
  const observedActiveUpgradeRef = useRef(false);

  const seedJob = status?.activeUpgrade ?? status?.latestUpgrade ?? null;
  const [pollingActive, setPollingActive] = useState(false);
  const [upgradeTriggered, setUpgradeTriggered] = useState(false);

  const shouldEnableCurrentQuery =
    canView && Boolean(status?.activeUpgrade || status?.latestUpgrade || pollingActive || upgradeTriggered);

  const currentUpgradeQuery = useCurrentSystemUpgradeQuery(
    shouldEnableCurrentQuery,
    pollingActive && !reconnecting && !reconnectTimedOut && !reconnectedReady,
  );

  const currentJob = currentUpgradeQuery.data?.job ?? seedJob;
  const currentJobActive = isActiveUpgradeStatus(currentJob?.status);

  useEffect(() => {
    if (!reconnectTimedOut && !reconnectedReady) {
      setPollingActive(currentJobActive);
    } else if (!currentJobActive) {
      setPollingActive(false);
    }
  }, [currentJobActive, reconnectedReady, reconnectTimedOut]);

  useEffect(() => {
    if (currentJobActive || pollingActive) {
      observedActiveUpgradeRef.current = true;
    }
    if (currentJob?.status === "SUCCEEDED" || currentJob?.status === "FAILED") {
      if (reconnecting) setReconnecting(false);
      if (pollingActive) setPollingActive(false);
    }
    if (currentJob?.status === "FAILED" && reconnectedReady) {
      setReconnectedReady(false);
    }
    if (!currentJobActive && currentJob?.status === "SUCCEEDED" && observedActiveUpgradeRef.current) {
      observedActiveUpgradeRef.current = false;
      invalidateActiveSystemUpdateQueries(queryClient, locale, { status: true });
    } else if (!currentJobActive && (currentJob?.status === "FAILED" || currentJob?.status === "BLOCKED")) {
      observedActiveUpgradeRef.current = false;
    }
  }, [currentJob?.status, currentJobActive, locale, pollingActive, queryClient, reconnectedReady, reconnecting]);

  useEffect(() => {
    if (
      !reconnecting
      && !reconnectTimedOut
      && !reconnectedReady
      && pollingActive
      && currentUpgradeQuery.isError
      && (currentJob?.status === "RESTARTING" || currentJob?.status === "APPLYING")
      && isTransientReconnectError(currentUpgradeQuery.error)
    ) {
      setReconnecting(true);
      setReconnectTimedOut(false);
    }
  }, [
    currentJob?.status,
    currentUpgradeQuery.error,
    currentUpgradeQuery.isError,
    pollingActive,
    reconnectedReady,
    reconnectTimedOut,
    reconnecting,
  ]);

  useEffect(() => {
    if (!reconnecting) return undefined;
    let cancelled = false;
    const controller = new AbortController();
    const startedAt = Date.now();
    const maxWaitMs = 120_000;

    const probe = async () => {
      if (cancelled) return;
      if (Date.now() - startedAt >= maxWaitMs) {
        setReconnecting(false);
        setReconnectTimedOut(true);
        setPollingActive(false);
        return;
      }
      try {
        await api.getSetupStatus(controller.signal);
        if (cancelled) return;
        setReconnecting(false);
        setReconnectedReady(true);
        setPollingActive(false);
        invalidateActiveSystemUpdateQueries(queryClient, locale, { status: true, currentUpgrade: true });
      } catch {
        // Keep waiting while container/service restarts.
      }
    };

    const timer = window.setInterval(() => {
      void probe();
    }, 2_000);

    return () => {
      cancelled = true;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [locale, queryClient, reconnecting]);

  const resetReconnectState = useCallback(() => {
    setReconnecting(false);
    setReconnectedReady(false);
    setReconnectTimedOut(false);
  }, []);

  const markUpgradeStarted = useCallback(() => {
    observedActiveUpgradeRef.current = true;
    setUpgradeTriggered(true);
    setPollingActive(true);
  }, []);

  const syncActivePolling = useCallback(() => {
    setUpgradeTriggered(true);
    setPollingActive(true);
  }, []);

  return {
    currentJob,
    currentJobActive,
    pollingActive,
    isPollError: currentUpgradeQuery.isError,
    reconnecting,
    reconnectedReady,
    reconnectTimedOut,
    resetReconnectState,
    markUpgradeStarted,
    syncActivePolling,
  };
}
