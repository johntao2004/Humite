import { isNewerSemVer, parseSemVer } from "../features/updates/semver";
import { getActiveLocale } from "../i18n/active-locale";
import { translate } from "../i18n/messages";
import { randomId } from "../utils/random-id";
import { ApiRequestError } from "./errors";
import type {
  CurrentUpgradeJobResponse,
  SessionUser,
  SystemUpdateSettingsInput,
  SystemUpdateStatusView,
  UpgradeJobView,
} from "../domain/types";

const pause = (duration = 180) => (
  import.meta.env.MODE === "test"
    ? Promise.resolve()
    : new Promise((resolve) => window.setTimeout(resolve, duration))
);

function createDefaultDemoSystemUpdateState(): SystemUpdateStatusView {
  return {
    currentVersion: "1.0.0",
    settings: {
      autoCheckEnabled: true,
      channel: "STABLE",
      checkIntervalHours: 24,
    },
    checkState: {
      status: "UP_TO_DATE",
      lastCheckedAt: "2026-11-23T08:00:00Z",
      errorCode: null,
      errorDetail: null,
      rateLimitResetAt: null,
    },
    updateAvailable: false,
    latestRelease: null,
    dismissedTag: null,
    upgradeCapability: {
      supported: true,
      mode: "SIMULATED",
      runtime: "LOCAL",
      reasonCode: null,
      reasonMessage: null,
      manualSteps: [],
    },
    activeUpgrade: null,
    latestUpgrade: null,
  };
}

let demoSystemUpdateState: SystemUpdateStatusView = createDefaultDemoSystemUpdateState();

function cloneSystemUpdateState(state: SystemUpdateStatusView): SystemUpdateStatusView {
  return {
    ...state,
    settings: { ...state.settings },
    checkState: { ...state.checkState },
    latestRelease: state.latestRelease ? { ...state.latestRelease } : null,
    upgradeCapability: {
      ...state.upgradeCapability,
      manualSteps: state.upgradeCapability.manualSteps.map((step) => ({ ...step })),
    },
    activeUpgrade: state.activeUpgrade
      ? {
        ...state.activeUpgrade,
        manualSteps: state.activeUpgrade.manualSteps.map((step) => ({ ...step })),
      }
      : null,
    latestUpgrade: state.latestUpgrade
      ? {
        ...state.latestUpgrade,
        manualSteps: state.latestUpgrade.manualSteps.map((step) => ({ ...step })),
      }
      : null,
  };
}

export function setDemoSystemUpdateState(patch: Partial<SystemUpdateStatusView>): void {
  demoSystemUpdateState = cloneSystemUpdateState({
    ...demoSystemUpdateState,
    ...patch,
    settings: patch.settings ? { ...demoSystemUpdateState.settings, ...patch.settings } : demoSystemUpdateState.settings,
    checkState: patch.checkState ? { ...demoSystemUpdateState.checkState, ...patch.checkState } : demoSystemUpdateState.checkState,
    upgradeCapability: patch.upgradeCapability
      ? { ...demoSystemUpdateState.upgradeCapability, ...patch.upgradeCapability }
      : demoSystemUpdateState.upgradeCapability,
  });
}

export function resetDemoSystemUpdateState(): void {
  demoSystemUpdateState = createDefaultDemoSystemUpdateState();
}

const DEMO_ACTIVE_UPGRADE_STATUSES = new Set(["PENDING", "CHECKING", "PULLING", "APPLYING", "RESTARTING"]);

const DEMO_UPGRADE_SEQUENCE: Array<{ status: UpgradeJobView["status"]; progressPercent: number; stage: string }> = [
  { status: "CHECKING", progressPercent: 15, stage: "CHECKING" },
  { status: "PULLING", progressPercent: 45, stage: "PULLING" },
  { status: "APPLYING", progressPercent: 75, stage: "APPLYING" },
  { status: "RESTARTING", progressPercent: 95, stage: "RESTARTING" },
  { status: "SUCCEEDED", progressPercent: 100, stage: "SUCCEEDED" },
];

function hasDemoUpdatePermission(
  user: SessionUser | null,
  permission: "settings.updates.view" | "settings.updates.manage",
): boolean {
  if (!user) return false;
  if (user.role === "OWNER") return true;
  if (user.role !== "ADMIN") return false;
  try {
    const stored = sessionStorage.getItem("humite-demo-role-permissions");
    if (stored) {
      const parsed = JSON.parse(stored) as { grants?: Record<string, string[]> };
      const adminGrants = parsed?.grants?.ADMIN;
      if (Array.isArray(adminGrants)) {
        return adminGrants.includes(permission);
      }
    }
  } catch {
    // Fall back to default ADMIN grants when sessionStorage is unavailable or invalid.
  }
  return true;
}

export async function demoGetSystemUpdateStatus(user: SessionUser | null): Promise<SystemUpdateStatusView> {
  await pause(40);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.view")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesViewForbidden"), 403, "FORBIDDEN");
  }
  return cloneSystemUpdateState(demoSystemUpdateState);
}

export async function demoUpdateSystemUpdateSettings(
  user: SessionUser | null,
  input: SystemUpdateSettingsInput,
): Promise<SystemUpdateStatusView> {
  await pause(60);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.manage")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesManageForbidden"), 403, "FORBIDDEN");
  }
  if (input.channel !== undefined && input.channel !== "STABLE" && input.channel !== "PRERELEASE") {
    throw new ApiRequestError(translate(locale, "errors.httpFallback"), 400, "INVALID_UPDATE_CHANNEL");
  }
  if (
    input.checkIntervalHours !== undefined
    && (!Number.isInteger(input.checkIntervalHours) || input.checkIntervalHours < 1 || input.checkIntervalHours > 168)
  ) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesInvalidInterval"), 400, "INVALID_CHECK_INTERVAL");
  }
  const nextSettings = {
    autoCheckEnabled: input.autoCheckEnabled ?? demoSystemUpdateState.settings.autoCheckEnabled,
    channel: input.channel ?? demoSystemUpdateState.settings.channel,
    checkIntervalHours: input.checkIntervalHours ?? demoSystemUpdateState.settings.checkIntervalHours,
  };
  const channelDowngraded = nextSettings.channel === "STABLE" && demoSystemUpdateState.latestRelease?.prerelease;
  demoSystemUpdateState = {
    ...demoSystemUpdateState,
    settings: nextSettings,
    ...(channelDowngraded
      ? {
        updateAvailable: false,
        latestRelease: null,
        checkState: {
          ...demoSystemUpdateState.checkState,
          status: "UP_TO_DATE",
        },
      }
      : {}),
  };
  return cloneSystemUpdateState(demoSystemUpdateState);
}

export async function demoCheckSystemUpdates(user: SessionUser | null): Promise<SystemUpdateStatusView> {
  await pause(80);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.manage")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesManageForbidden"), 403, "FORBIDDEN");
  }
  const now = new Date().toISOString();
  const isPrereleaseChannel = demoSystemUpdateState.settings.channel === "PRERELEASE";
  const candidate = isPrereleaseChannel
    ? {
      tagName: "v1.2.0-rc.1",
      version: "1.2.0-rc.1",
      name: "Humite 1.2.0-rc.1",
      body: "## Pre-release Highlights\n- Experimental reader layout\n- [x] Verified migration",
      htmlUrl: "https://github.com/johntao2004/Humite/releases/tag/v1.2.0-rc.1",
      prerelease: true,
      publishedAt: "2026-11-22T12:00:00Z",
    }
    : {
      tagName: "v1.1.0",
      version: "1.1.0",
      name: "Humite 1.1.0",
      body: "## Release Highlights\n- Improved catalog indexing\n- Security updates",
      htmlUrl: "https://github.com/johntao2004/Humite/releases/tag/v1.1.0",
      prerelease: false,
      publishedAt: "2026-11-20T10:00:00Z",
    };
  const hasNewer = isNewerSemVer(candidate.tagName, demoSystemUpdateState.currentVersion);
  demoSystemUpdateState = {
    ...demoSystemUpdateState,
    updateAvailable: hasNewer,
    latestRelease: candidate,
    checkState: {
      status: hasNewer ? "UPDATE_AVAILABLE" : "UP_TO_DATE",
      lastCheckedAt: now,
      errorCode: null,
      errorDetail: null,
      rateLimitResetAt: null,
    },
  };
  return cloneSystemUpdateState(demoSystemUpdateState);
}

export async function demoDismissSystemUpdate(
  user: SessionUser | null,
  tagName: string,
): Promise<SystemUpdateStatusView> {
  await pause(40);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.manage")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesManageForbidden"), 403, "FORBIDDEN");
  }
  const normalizedTag = tagName.trim();
  if (!normalizedTag || normalizedTag.length > 100 || !parseSemVer(normalizedTag)) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesInvalidTag"), 400, "INVALID_RELEASE_TAG");
  }
  demoSystemUpdateState = {
    ...demoSystemUpdateState,
    dismissedTag: normalizedTag,
  };
  return cloneSystemUpdateState(demoSystemUpdateState);
}

export async function demoTriggerSystemUpgrade(
  user: SessionUser | null,
  targetTag?: string,
): Promise<UpgradeJobView> {
  await pause(80);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.manage")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesManageForbidden"), 403, "FORBIDDEN");
  }
  if (demoSystemUpdateState.activeUpgrade && DEMO_ACTIVE_UPGRADE_STATUSES.has(demoSystemUpdateState.activeUpgrade.status)) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesAlreadyRunning"), 409, "UPGRADE_ALREADY_IN_PROGRESS");
  }
  const now = new Date().toISOString();
  const release = demoSystemUpdateState.latestRelease;
  if (!demoSystemUpdateState.updateAvailable || !release) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesNotAvailable"), 409, "UPDATE_NOT_AVAILABLE");
  }
  const resolvedTag = targetTag?.trim() || release.tagName;
  if (resolvedTag !== release.tagName) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesNotAvailable"), 409, "UPDATE_NOT_AVAILABLE");
  }
  if (!demoSystemUpdateState.upgradeCapability.supported) {
    const blockedJob: UpgradeJobView = {
      id: randomId(),
      targetTag: resolvedTag,
      targetVersion: release.version,
      fromVersion: demoSystemUpdateState.currentVersion,
      channel: demoSystemUpdateState.settings.channel,
      strategy: "RESTRICTED",
      status: "BLOCKED",
      stage: "BLOCKED",
      progressPercent: 0,
      message: demoSystemUpdateState.upgradeCapability.reasonMessage ?? translate(locale, "errors.demoUpdatesRestricted"),
      errorCode: demoSystemUpdateState.upgradeCapability.reasonCode ?? "UPGRADE_ENVIRONMENT_RESTRICTED",
      errorDetail: demoSystemUpdateState.upgradeCapability.reasonMessage ?? translate(locale, "errors.demoUpdatesRestricted"),
      manualSteps: demoSystemUpdateState.upgradeCapability.manualSteps.map((step) => ({ ...step })),
      requestedBy: user?.id ?? null,
      startedAt: now,
      completedAt: now,
      updatedAt: now,
    };
    demoSystemUpdateState = {
      ...demoSystemUpdateState,
      latestUpgrade: blockedJob,
    };
    throw new ApiRequestError(
      demoSystemUpdateState.upgradeCapability.reasonMessage ?? translate(locale, "errors.demoUpdatesRestricted"),
      409,
      "UPGRADE_ENVIRONMENT_RESTRICTED",
      undefined,
      demoSystemUpdateState.upgradeCapability.reasonCode ?? undefined,
      demoSystemUpdateState.upgradeCapability.manualSteps.map((step) => ({ ...step })),
    );
  }
  const job: UpgradeJobView = {
    id: randomId(),
    targetTag: release.tagName,
    targetVersion: release.version,
    fromVersion: demoSystemUpdateState.currentVersion,
    channel: demoSystemUpdateState.settings.channel,
    strategy: "SIMULATED",
    status: "CHECKING",
    stage: "CHECKING",
    progressPercent: 15,
    message: null,
    errorCode: null,
    errorDetail: null,
    manualSteps: [],
    requestedBy: user?.id ?? null,
    startedAt: now,
    completedAt: null,
    updatedAt: now,
  };
  demoSystemUpdateState = {
    ...demoSystemUpdateState,
    activeUpgrade: job,
    latestUpgrade: job,
  };
  return { ...job, manualSteps: [] };
}

export async function demoGetCurrentSystemUpgrade(user: SessionUser | null): Promise<CurrentUpgradeJobResponse> {
  await pause(40);
  const locale = getActiveLocale();
  if (!hasDemoUpdatePermission(user, "settings.updates.view")) {
    throw new ApiRequestError(translate(locale, "errors.demoUpdatesViewForbidden"), 403, "FORBIDDEN");
  }
  const active = demoSystemUpdateState.activeUpgrade;
  if (!active) {
    return {
      job: demoSystemUpdateState.latestUpgrade
        ? {
          ...demoSystemUpdateState.latestUpgrade,
          manualSteps: demoSystemUpdateState.latestUpgrade.manualSteps.map((s) => ({ ...s })),
        }
        : null,
    };
  }
  const currentIndex = DEMO_UPGRADE_SEQUENCE.findIndex((step) => step.status === active.status);
  const nextStep = DEMO_UPGRADE_SEQUENCE[Math.min(Math.max(currentIndex + 1, 0), DEMO_UPGRADE_SEQUENCE.length - 1)];
  const now = new Date().toISOString();
  const updatedJob: UpgradeJobView = {
    ...active,
    status: nextStep.status,
    stage: nextStep.stage,
    progressPercent: nextStep.progressPercent,
    completedAt: nextStep.status === "SUCCEEDED" ? now : null,
    updatedAt: now,
  };
  if (nextStep.status === "SUCCEEDED") {
    demoSystemUpdateState = {
      ...demoSystemUpdateState,
      currentVersion: updatedJob.targetVersion,
      updateAvailable: false,
      checkState: {
        ...demoSystemUpdateState.checkState,
        status: "UP_TO_DATE",
      },
      activeUpgrade: null,
      latestUpgrade: updatedJob,
    };
  } else {
    demoSystemUpdateState = {
      ...demoSystemUpdateState,
      activeUpgrade: updatedJob,
      latestUpgrade: updatedJob,
    };
  }
  return { job: { ...updatedJob, manualSteps: [] } };
}
