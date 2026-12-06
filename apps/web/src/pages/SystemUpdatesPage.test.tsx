import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, ApiRequestError, resetDemoSystemUpdateState } from "../api/client";
import { defaultGrants } from "../auth/permissions";
import { SiteLanguageMenu } from "../components/SiteLanguageMenu";
import type { SystemUpdateStatusView, UpgradeJobView } from "../domain/types";
import { getActiveLocale } from "../i18n/active-locale";
import { useI18n } from "../i18n/I18nContext";
import { TestProviders } from "../test/TestProviders";
import { SystemUpdatesPage } from "./SystemUpdatesPage";

const authState = vi.hoisted(() => ({
  role: "OWNER" as "OWNER" | "ADMIN" | "MEMBER",
  id: "user-owner",
}));

vi.mock("../auth/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      user: {
        id: authState.id,
        username: authState.role.toLowerCase(),
        displayName: authState.role,
        role: authState.role,
        mustChangePassword: false,
      },
      logout: vi.fn(),
      ready: true,
    }),
  };
});

function makeStatus(overrides: Partial<SystemUpdateStatusView> = {}): SystemUpdateStatusView {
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
      mode: "DOCKER_SOCKET",
      runtime: "DOCKER",
      reasonCode: null,
      reasonMessage: null,
      manualSteps: [],
    },
    activeUpgrade: null,
    latestUpgrade: null,
    ...overrides,
  };
}

function makeUpdateAvailableStatus(overrides: Partial<SystemUpdateStatusView> = {}): SystemUpdateStatusView {
  return makeStatus({
    checkState: {
      status: "UPDATE_AVAILABLE",
      lastCheckedAt: "2026-11-23T08:00:00Z",
      errorCode: null,
      errorDetail: null,
      rateLimitResetAt: null,
    },
    updateAvailable: true,
    latestRelease: {
      tagName: "v1.2.0",
      version: "1.2.0",
      name: "Humite 1.2.0",
      body: "## Improvements\n- Faster indexing",
      htmlUrl: "https://github.com/johntao2004/Humite/releases/tag/v1.2.0",
      prerelease: false,
      publishedAt: "2026-11-23T07:00:00Z",
    },
    ...overrides,
  });
}

function makeJob(overrides: Partial<UpgradeJobView> = {}): UpgradeJobView {
  return {
    id: "job-1",
    targetTag: "v1.2.0",
    targetVersion: "1.2.0",
    fromVersion: "1.0.0",
    channel: "STABLE",
    strategy: "DOCKER_SOCKET",
    status: "CHECKING",
    stage: "CHECKING",
    progressPercent: 15,
    message: null,
    errorCode: null,
    errorDetail: null,
    manualSteps: [],
    requestedBy: "user-owner",
    startedAt: "2026-11-23T08:05:00Z",
    completedAt: null,
    updatedAt: "2026-11-23T08:05:00Z",
    ...overrides,
  };
}

function renderPage(locale: "zh-CN" | "en" = "zh-CN") {
  return render(
    <TestProviders initialPath="/settings#system/updates" locale={locale}>
      <SystemUpdatesPage />
    </TestProviders>,
  );
}

describe("SystemUpdatesPage", () => {
  const originalClipboard = navigator.clipboard;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    resetDemoSystemUpdateState();
    authState.role = "OWNER";
    authState.id = "user-owner";
    Object.defineProperty(navigator, "clipboard", {
      writable: true,
      configurable: true,
      value: { writeText: vi.fn(async () => undefined) },
    });
  });

  afterEach(() => {
    Object.defineProperty(navigator, "clipboard", {
      writable: true,
      configurable: true,
      value: originalClipboard,
    });
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("displays version/runtime status and handles manual check diagnostics including rate-limit and timeout", async () => {
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(makeStatus());
    const checkSpy = vi.spyOn(api, "checkSystemUpdates").mockResolvedValueOnce(
      makeStatus({
        checkState: {
          status: "RATE_LIMITED",
          lastCheckedAt: "2026-11-23T09:00:00Z",
          errorCode: "GITHUB_RATE_LIMITED",
          errorDetail: "更新检查服务暂时繁忙，系统将在冷却后自动重试。",
          rateLimitResetAt: "2026-11-23T10:00:00Z",
        },
      }),
    );

    renderPage();
    expect(await screen.findByText("1.0.0")).toBeInTheDocument();
    expect(screen.getByText("Docker 容器")).toBeInTheDocument();
    expect(screen.getByText("已是最新版本")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("更新检查服务暂时繁忙，系统将在冷却后自动重试。")).toBeInTheDocument();
    expect(screen.getByText("暂缓检查")).toBeInTheDocument();
    expect(screen.queryByText("错误代码：GITHUB_RATE_LIMITED")).not.toBeInTheDocument();
    expect(screen.getByText(/预计可在/)).toBeInTheDocument();

    checkSpy.mockResolvedValueOnce(
      makeStatus({
        checkState: {
          status: "TIMEOUT",
          lastCheckedAt: "2026-11-23T09:05:00Z",
          errorCode: "GITHUB_TIMEOUT",
          errorDetail: "Request timed out.",
          rateLimitResetAt: null,
        },
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "检查更新" }));
    expect(await screen.findByText("Request timed out.")).toBeInTheDocument();
    expect(screen.getByText("错误代码：GITHUB_TIMEOUT")).toBeInTheDocument();
  });

  it("saves release channel, auto-check switch, and validated interval, while enforcing read-only mode for view-only admins", async () => {
    const initial = makeStatus();
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(initial);
    const saveSpy = vi.spyOn(api, "updateSystemUpdateSettings").mockImplementation(async (input) => ({
      ...initial,
      settings: {
        ...initial.settings,
        ...input,
      },
    }));

    const ownerView = renderPage();
    await screen.findByText("1.0.0");

    // Change channel from STABLE to PRERELEASE
    fireEvent.mouseDown(screen.getByRole("combobox", { name: "更新渠道" }));
    fireEvent.click(await screen.findByText("包含预发布版 (Pre-release)"));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledWith({ channel: "PRERELEASE" }));

    // Toggle auto-check off
    fireEvent.click(screen.getByRole("switch", { name: "启用自动检查更新" }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledWith({ autoCheckEnabled: false }));

    // Invalid interval rejected client-side
    const intervalField = screen.getByRole("spinbutton", { name: "检查间隔（小时）" });
    fireEvent.change(intervalField, { target: { value: "200" } });
    fireEvent.click(screen.getByRole("button", { name: "应用间隔" }));
    expect(await screen.findByText("检查间隔必须在 1 到 168 小时之间。")).toBeInTheDocument();

    // Valid interval saved
    fireEvent.change(intervalField, { target: { value: "12" } });
    fireEvent.click(screen.getByRole("button", { name: "应用间隔" }));
    await waitFor(() => expect(saveSpy).toHaveBeenCalledWith({ checkIntervalHours: 12 }));
    expect(await screen.findByText("更新设置已保存。")).toBeInTheDocument();
    ownerView.unmount();

    // View-only admin sees read-only alert and disabled controls
    authState.role = "ADMIN";
    authState.id = "user-admin-ro";
    sessionStorage.setItem(
      "humite-demo-role-permissions",
      JSON.stringify({
        revision: 1,
        grants: {
          OWNER: defaultGrants("OWNER"),
          ADMIN: defaultGrants("ADMIN").filter((code) => code !== "settings.updates.manage"),
          MEMBER: defaultGrants("MEMBER"),
        },
      }),
    );

    renderPage();
    expect(await screen.findByText("当前账户仅有查看权限，无法修改更新设置或执行升级。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "检查更新" })).toBeDisabled();
    expect(screen.getByRole("switch", { name: "启用自动检查更新" })).toBeDisabled();
  });

  it("executes in-app upgrade after confirmation, polls stages, and recovers cleanly through restart reconnection", async () => {
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(makeUpdateAvailableStatus());
    const triggerSpy = vi.spyOn(api, "triggerSystemUpgrade").mockResolvedValue(makeJob({ status: "CHECKING", progressPercent: 15 }));
    let resolveSettledUpgrade!: (value: { job: UpgradeJobView | null }) => void;
    const settledUpgradePromise = new Promise<{ job: UpgradeJobView | null }>((resolve) => {
      resolveSettledUpgrade = resolve;
    });
    const currentSpy = vi
      .spyOn(api, "getCurrentSystemUpgrade")
      .mockResolvedValueOnce({ job: makeJob({ status: "CHECKING", stage: "CHECKING", progressPercent: 15 }) })
      .mockResolvedValueOnce({ job: makeJob({ status: "RESTARTING", stage: "RESTARTING", progressPercent: 95 }) })
      .mockRejectedValueOnce(new ApiRequestError("Service Unavailable", 503, "HTTP_503"))
      .mockImplementationOnce(() => settledUpgradePromise);
    const setupStatusSpy = vi
      .spyOn(api, "getSetupStatus")
      .mockRejectedValueOnce(new ApiRequestError("Bad Gateway", 502, "HTTP_502"))
      .mockResolvedValue({ initialized: true });

    renderPage();
    expect(await screen.findByText("1.2.0")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "应用内升级" }));
    expect(triggerSpy).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole("dialog");
    expect(confirmDialog).toHaveTextContent("确认升级到 1.2.0？");
    fireEvent.click(screen.getByRole("button", { name: "开始升级" }));

    await waitFor(() => expect(triggerSpy).toHaveBeenCalledWith("v1.2.0"));
    expect(await screen.findByText("15%")).toBeInTheDocument();

    // Advance polling into RESTARTING, then transient 503 -> reconnecting probe -> 200 setup-status
    await waitFor(() => expect(currentSpy).toHaveBeenCalled(), { timeout: 6_000 });
    await waitFor(() => expect(screen.getByText("95%")).toBeInTheDocument(), { timeout: 6_000 });
    await waitFor(() => expect(screen.getByText("服务正在重启以应用新版本，正在等待恢复连接…")).toBeInTheDocument(), { timeout: 6_000 });
    await waitFor(() => expect(setupStatusSpy).toHaveBeenCalledTimes(2), { timeout: 8_000 });

    // Even before getCurrentSystemUpgrade settles to SUCCEEDED, reconnecting must disappear and not coexist with reconnectedReload
    await waitFor(() => expect(screen.getByText("服务已重新上线，请刷新页面以加载新版本。")).toBeInTheDocument(), { timeout: 6_000 });
    expect(screen.getByRole("button", { name: "立即刷新" })).toBeInTheDocument();
    expect(screen.queryByText("服务正在重启以应用新版本，正在等待恢复连接…")).not.toBeInTheDocument();
    expect(screen.queryByText("暂时无法获取最新升级进度，正在重试…")).not.toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "95");

    // Settle getCurrentSystemUpgrade to SUCCEEDED and confirm progress reaches 100% with no further setup-status polling
    const callsAfterReconnect = setupStatusSpy.mock.calls.length;
    resolveSettledUpgrade({ job: makeJob({ status: "SUCCEEDED", stage: "SUCCEEDED", progressPercent: 100 }) });
    await waitFor(() => expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "100"), { timeout: 6_000 });
    expect(screen.queryByText("服务正在重启以应用新版本，正在等待恢复连接…")).not.toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 2_200));
    expect(setupStatusSpy).toHaveBeenCalledTimes(callsAfterReconnect);
  });

  it("shows reconnectTimeout after 120s without re-entering reconnecting or leaking setup-status polling", async () => {
    vi.useFakeTimers();
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(
      makeUpdateAvailableStatus({
        activeUpgrade: makeJob({ status: "RESTARTING", stage: "RESTARTING", progressPercent: 95 }),
      }),
    );
    vi.spyOn(api, "getCurrentSystemUpgrade").mockRejectedValue(
      new ApiRequestError("Gateway Timeout", 504, "HTTP_504"),
    );
    const setupStatusSpy = vi.spyOn(api, "getSetupStatus").mockRejectedValue(
      new ApiRequestError("Gateway Timeout", 504, "HTTP_504"),
    );

    renderPage();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(screen.getByText("服务正在重启以应用新版本，正在等待恢复连接…")).toBeInTheDocument();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });

    expect(screen.getByText("等待服务重连超时，请检查容器或进程状态后手动刷新。")).toBeInTheDocument();
    expect(screen.queryByText("服务正在重启以应用新版本，正在等待恢复连接…")).not.toBeInTheDocument();
    expect(screen.queryByText("暂时无法获取最新升级进度，正在重试…")).not.toBeInTheDocument();

    const callsAtTimeout = setupStatusSpy.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });

    expect(screen.getByText("等待服务重连超时，请检查容器或进程状态后手动刷新。")).toBeInTheDocument();
    expect(screen.queryByText("服务正在重启以应用新版本，正在等待恢复连接…")).not.toBeInTheDocument();
    expect(setupStatusSpy).toHaveBeenCalledTimes(callsAtTimeout);
  });

  it("does not redundantly invalidate update status on mount when latestUpgrade is already SUCCEEDED", async () => {
    const succeededJob = makeJob({ status: "SUCCEEDED", stage: "SUCCEEDED", progressPercent: 100 });
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(
      makeStatus({ latestUpgrade: succeededJob }),
    );
    const currentUpgradeSpy = vi.spyOn(api, "getCurrentSystemUpgrade").mockResolvedValue({ job: succeededJob });

    renderPage();
    expect(await screen.findByText("已成功升级到 1.2.0。")).toBeInTheDocument();
    await waitFor(() => expect(currentUpgradeSpy).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });
    expect(statusSpy).toHaveBeenCalledTimes(1);
  });

  it("renders restricted manual instructions with clipboard fallback and handles 409 UPGRADE_ENVIRONMENT_RESTRICTED", async () => {
    const steps = [
      {
        title: "Pull latest image",
        description: "Pull the updated container image on the host.",
        command: "docker compose pull app",
      },
      {
        title: "Recreate container",
        description: "Restart the stack cleanly.",
        command: "docker compose up -d",
      },
    ];

    // 1. Pre-flight restricted environment + clipboard copy + missing clipboard fallback
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(
      makeUpdateAvailableStatus({
        upgradeCapability: {
          supported: false,
          mode: "RESTRICTED",
          runtime: "DOCKER",
          reasonCode: "DOCKER_SOCKET_MISSING",
          reasonMessage: "Docker socket /var/run/docker.sock is not mounted.",
          manualSteps: steps,
        },
      }),
    );

    const restrictedView = renderPage();
    expect(await screen.findByText("当前运行环境不支持应用内自动升级")).toBeInTheDocument();
    expect(screen.getByText("Docker socket /var/run/docker.sock is not mounted.")).toBeInTheDocument();
    expect(screen.getByText("受限原因：DOCKER_SOCKET_MISSING")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "应用内升级" })).not.toBeInTheDocument();

    const copyButtons = screen.getAllByRole("button", { name: "复制命令" });
    fireEvent.click(copyButtons[0]);
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith("docker compose pull app"));
    expect(await screen.findByRole("button", { name: "已复制命令" })).toBeInTheDocument();

    // Simulate unavailable clipboard (e.g., insecure HTTP NAS LAN)
    Object.defineProperty(navigator, "clipboard", {
      writable: true,
      configurable: true,
      value: undefined,
    });
    fireEvent.click(screen.getByRole("button", { name: "复制命令" }));
    expect(await screen.findByText("当前浏览器无法自动复制，请选中命令手动复制。")).toBeInTheDocument();
    restrictedView.unmount();

    // 2. Runtime 409 UPGRADE_ENVIRONMENT_RESTRICTED fallback
    statusSpy.mockResolvedValue(makeUpdateAvailableStatus());
    vi.spyOn(api, "triggerSystemUpgrade").mockRejectedValue(
      new ApiRequestError(
        "Docker socket permission denied.",
        409,
        "UPGRADE_ENVIRONMENT_RESTRICTED",
        "trace-12345678",
        "DOCKER_SOCKET_PERMISSION_DENIED",
        steps,
      ),
    );

    renderPage("en");
    await screen.findByRole("button", { name: "Upgrade In-App" });
    fireEvent.click(screen.getByRole("button", { name: "Upgrade In-App" }));
    fireEvent.click(await screen.findByRole("button", { name: "Start Upgrade" }));

    expect(await screen.findByText("In-app upgrade is unavailable in this environment")).toBeInTheDocument();
    expect(screen.getByText("Docker socket permission denied.")).toBeInTheDocument();
    expect(screen.getByText("Restriction code: DOCKER_SOCKET_PERMISSION_DENIED")).toBeInTheDocument();
    expect(screen.getByDisplayValue("docker compose pull app")).toBeInTheDocument();
  });

  it("clears reconnectedReload when post-restart job is FAILED and guards Retry Upgrade and Upgrade In-App against double clicks", async () => {
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(
      makeUpdateAvailableStatus({
        activeUpgrade: makeJob({ status: "RESTARTING", stage: "RESTARTING", progressPercent: 95 }),
      }),
    );
    let resolveRetry!: (job: UpgradeJobView) => void;
    const retryPromise = new Promise<UpgradeJobView>((resolve) => {
      resolveRetry = resolve;
    });
    const triggerSpy = vi.spyOn(api, "triggerSystemUpgrade").mockReturnValueOnce(retryPromise);
    vi.spyOn(api, "getCurrentSystemUpgrade")
      .mockRejectedValueOnce(new ApiRequestError("Service Unavailable", 503, "HTTP_503"))
      .mockResolvedValueOnce({
        job: makeJob({
          status: "FAILED",
          stage: "FAILED",
          progressPercent: 95,
          errorCode: "UPGRADE_RESTART_INCOMPLETE",
          errorDetail: "Health check failed after restart",
        }),
      });
    vi.spyOn(api, "getSetupStatus").mockResolvedValue({ initialized: true });

    renderPage("en");
    expect(await screen.findByText("Service is restarting to apply the update. Waiting to reconnect...")).toBeInTheDocument();

    await waitFor(
      () => expect(screen.getByText("Upgrade failed: Health check failed after restart")).toBeInTheDocument(),
      { timeout: 8_000 },
    );
    expect(screen.queryByText("Service is back online. Reload to load the new version.")).not.toBeInTheDocument();

    const retryBtn = screen.getByRole("button", { name: "Retry Upgrade" });
    fireEvent.click(retryBtn);
    fireEvent.click(retryBtn);
    await waitFor(() => expect(retryBtn).toBeDisabled());
    expect(triggerSpy).toHaveBeenCalledTimes(1);

    resolveRetry(makeJob({ status: "CHECKING", progressPercent: 15 }));
    expect(await screen.findByText("15%")).toBeInTheDocument();
  });

  it("prevents stacked confirm dialogs on double-click and handles load, mutation, polling, 409 sync, and unsafe URL edges", async () => {
    // 1. statusQuery.isError renders loadError
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockRejectedValueOnce(new Error("Status down"));
    const errView = renderPage("en");
    expect(await screen.findByText("Unable to load system update status. Please try again later.")).toBeInTheDocument();
    errView.unmount();

    // 2. checkMutation rejection, saveSettingsMutation rejection, unsafe javascript: URL suppression,
    // double-click confirm guard, 409 UPGRADE_ALREADY_IN_PROGRESS cache sync, and pollError
    statusSpy.mockResolvedValue(
      makeUpdateAvailableStatus({
        latestRelease: {
          tagName: "v1.2.0",
          version: "1.2.0",
          name: "Humite 1.2.0",
          body: "## Notes\n- Bug fixes",
          htmlUrl: "javascript:alert(1)",
          prerelease: false,
          publishedAt: "2026-11-23T07:00:00Z",
        },
      }),
    );
    vi.spyOn(api, "checkSystemUpdates").mockRejectedValueOnce(new Error("Check failed"));
    vi.spyOn(api, "updateSystemUpdateSettings").mockRejectedValueOnce(new Error("Save failed"));
    vi.spyOn(api, "triggerSystemUpgrade")
      .mockRejectedValueOnce(new ApiRequestError("Already running", 409, "UPGRADE_ALREADY_IN_PROGRESS"))
      .mockRejectedValueOnce(new Error("Unexpected start error"));
    vi.spyOn(api, "getCurrentSystemUpgrade")
      .mockResolvedValueOnce({ job: makeJob({ status: "PULLING", stage: "PULLING", progressPercent: 45 }) })
      .mockRejectedValue(new ApiRequestError("Gateway timeout", 504, "HTTP_504"));

    renderPage("en");
    expect(await screen.findByText("1.2.0")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "View on GitHub" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
    expect(await screen.findByText("Check failed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", { name: "Enable automatic update checks" }));
    expect(await screen.findByText("Save failed")).toBeInTheDocument();

    // Double-clicking "Upgrade In-App" must open only ONE confirmation modal
    const upgradeBtn = screen.getByRole("button", { name: "Upgrade In-App" });
    fireEvent.click(upgradeBtn);
    fireEvent.click(upgradeBtn);
    const dialogs = await screen.findAllByRole("dialog");
    expect(dialogs).toHaveLength(1);

    // Confirm -> 409 UPGRADE_ALREADY_IN_PROGRESS syncs active job and surfaces polling warning on transient error
    fireEvent.click(screen.getByRole("button", { name: "Start Upgrade" }));
    expect(await screen.findByText("Already running")).toBeInTheDocument();
    expect(await screen.findByText("45%")).toBeInTheDocument();
    await waitFor(
      () => expect(screen.getByText("Unable to fetch upgrade progress. Retrying...")).toBeInTheDocument(),
      { timeout: 6_000 },
    );
  });

  it("refetches status and updates checkState.errorDetail without stale opposite-locale text on live locale switch", async () => {
    let resolvedInEn = false;
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockImplementation(async () => {
      const activeLocale = getActiveLocale();
      if (resolvedInEn) {
        return makeStatus({
          checkState: {
            status: "UP_TO_DATE",
            lastCheckedAt: "2026-11-23T09:10:00Z",
            errorCode: null,
            errorDetail: null,
            rateLimitResetAt: null,
          },
        });
      }
      return makeStatus({
        checkState: {
          status: "RATE_LIMITED",
          lastCheckedAt: "2026-11-23T09:00:00Z",
          errorCode: "GITHUB_RATE_LIMITED",
          errorDetail:
            activeLocale === "en"
              ? "Update service is temporarily busy. Checks will resume automatically after cooldown."
              : "更新检查服务暂时繁忙，系统将在冷却后自动重试。",
          rateLimitResetAt: null,
        },
      });
    });
    vi.spyOn(api, "checkSystemUpdates").mockImplementation(async () => {
      resolvedInEn = true;
      return makeStatus({
        checkState: {
          status: "UP_TO_DATE",
          lastCheckedAt: "2026-11-23T09:10:00Z",
          errorCode: null,
          errorDetail: null,
          rateLimitResetAt: null,
        },
      });
    });

    function LocaleControls() {
      const { setLanguage } = useI18n();
      return (
        <div>
          <button type="button" onClick={() => void setLanguage("en")}>Switch to English</button>
          <button type="button" onClick={() => void setLanguage("zh-CN")}>Switch to Chinese</button>
        </div>
      );
    }

    render(
      <TestProviders initialPath="/settings#system/updates" locale="zh-CN">
        <LocaleControls />
        <SystemUpdatesPage />
      </TestProviders>,
    );

    expect(await screen.findByText("更新检查服务暂时繁忙，系统将在冷却后自动重试。")).toBeInTheDocument();
    expect(statusSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Switch to English" }));
    await waitFor(() => expect(statusSpy).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Update service is temporarily busy. Checks will resume automatically after cooldown.")).toBeInTheDocument();
    expect(screen.queryByText("更新检查服务暂时繁忙，系统将在冷却后自动重试。")).not.toBeInTheDocument();
    expect(screen.getByText("Check paused")).toBeInTheDocument();

    // Mutate check state in English, then switch back to zh-CN: cached zh-CN error must not resurrect
    fireEvent.click(screen.getByRole("button", { name: "Check for Updates" }));
    expect(await screen.findByText("Up to date")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Switch to Chinese" }));
    await waitFor(() => expect(statusSpy).toHaveBeenCalledTimes(3));
    expect(await screen.findByText("已是最新版本")).toBeInTheDocument();
    expect(screen.queryByText("更新检查服务暂时繁忙，系统将在冷却后自动重试。")).not.toBeInTheDocument();
  });

  it("re-localizes 409 UPGRADE_ENVIRONMENT_RESTRICTED reasonMessage and manualSteps when locale switches live", async () => {
    const zhSteps = [
      {
        title: "拉取最新镜像",
        description: "在宿主机拉取最新镜像。",
        command: "docker compose pull app",
      },
    ];
    const enSteps = [
      {
        title: "Pull latest image",
        description: "Pull the updated container image on the host.",
        command: "docker compose pull app",
      },
    ];

    let restrictedRecorded = false;
    const requestedLocales: string[] = [];
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockImplementation(async () => {
      const activeLocale = getActiveLocale();
      requestedLocales.push(activeLocale);
      if (!restrictedRecorded) {
        return makeUpdateAvailableStatus();
      }
      if (activeLocale === "en") {
        return makeUpdateAvailableStatus({
          upgradeCapability: {
            supported: false,
            mode: "RESTRICTED",
            runtime: "DOCKER",
            reasonCode: "DOCKER_SOCKET_PERMISSION_DENIED",
            reasonMessage: "Docker socket permission denied.",
            manualSteps: enSteps,
          },
          latestUpgrade: makeJob({
            status: "BLOCKED",
            stage: "BLOCKED",
            progressPercent: 0,
            message: "Docker socket permission denied.",
            errorCode: "DOCKER_SOCKET_PERMISSION_DENIED",
            errorDetail: "Docker socket permission denied.",
            manualSteps: enSteps,
          }),
        });
      }
      return makeUpdateAvailableStatus({
        upgradeCapability: {
          supported: false,
          mode: "RESTRICTED",
          runtime: "DOCKER",
          reasonCode: "DOCKER_SOCKET_PERMISSION_DENIED",
          reasonMessage: "Docker 套接字权限不足。",
          manualSteps: zhSteps,
        },
      });
    });

    vi.spyOn(api, "triggerSystemUpgrade").mockImplementation(async () => {
      restrictedRecorded = true;
      throw new ApiRequestError(
        "Docker 套接字权限不足。",
        409,
        "UPGRADE_ENVIRONMENT_RESTRICTED",
        "trace-r6-1",
        "DOCKER_SOCKET_PERMISSION_DENIED",
        zhSteps,
      );
    });

    const firstView = render(
      <TestProviders initialPath="/settings#system/updates" locale="zh-CN">
        <SiteLanguageMenu />
        <SystemUpdatesPage />
      </TestProviders>,
    );

    await screen.findByRole("button", { name: "应用内升级" });
    fireEvent.click(screen.getByRole("button", { name: "应用内升级" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始升级" }));

    expect(await screen.findByText("当前运行环境不支持应用内自动升级")).toBeInTheDocument();
    expect(screen.getByText("Docker 套接字权限不足。")).toBeInTheDocument();
    expect(screen.getByText("拉取最新镜像")).toBeInTheDocument();
    expect(screen.getByText("在宿主机拉取最新镜像。")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => expect(requestedLocales).toContain("en"));
    expect(await screen.findByText("In-app upgrade is unavailable in this environment")).toBeInTheDocument();
    expect(screen.getByText("Docker socket permission denied.")).toBeInTheDocument();
    expect(screen.getByText("Pull latest image")).toBeInTheDocument();
    expect(screen.getByText("Pull the updated container image on the host.")).toBeInTheDocument();
    expect(screen.queryByText("Docker 套接字权限不足。")).not.toBeInTheDocument();
    expect(screen.queryByText("拉取最新镜像")).not.toBeInTheDocument();
    expect(screen.queryByText("在宿主机拉取最新镜像。")).not.toBeInTheDocument();
    firstView.unmount();
    localStorage.clear();

    // Also verify blockedFallbackJob when upgradeCapability.supported remains true while latestUpgrade is BLOCKED
    restrictedRecorded = false;
    requestedLocales.length = 0;
    statusSpy.mockImplementation(async () => {
      const activeLocale = getActiveLocale();
      requestedLocales.push(activeLocale);
      if (!restrictedRecorded) {
        return makeUpdateAvailableStatus();
      }
      return makeUpdateAvailableStatus({
        upgradeCapability: {
          supported: true,
          mode: "DOCKER_SOCKET",
          runtime: "DOCKER",
          reasonCode: null,
          reasonMessage: null,
          manualSteps: [],
        },
        latestUpgrade: makeJob({
          status: "BLOCKED",
          stage: "BLOCKED",
          progressPercent: 0,
          message: activeLocale === "en" ? "Docker socket unavailable." : "Docker 套接字不可用。",
          errorCode: "DOCKER_SOCKET_MISSING",
          errorDetail: activeLocale === "en" ? "Docker socket unavailable." : "Docker 套接字不可用。",
          manualSteps: activeLocale === "en" ? enSteps : zhSteps,
        }),
      });
    });

    render(
      <TestProviders initialPath="/settings#system/updates" locale="zh-CN">
        <SiteLanguageMenu />
        <SystemUpdatesPage />
      </TestProviders>,
    );

    await screen.findByRole("button", { name: "应用内升级" });
    fireEvent.click(screen.getByRole("button", { name: "应用内升级" }));
    fireEvent.click(await screen.findByRole("button", { name: "开始升级" }));

    expect(await screen.findByText("Docker 套接字权限不足。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换界面语言" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "English" }));

    await waitFor(() => expect(requestedLocales).toContain("en"));
    expect(await screen.findByText("In-app upgrade is unavailable in this environment")).toBeInTheDocument();
    expect(screen.getByText("Docker socket unavailable.")).toBeInTheDocument();
    expect(screen.getByText("Pull latest image")).toBeInTheDocument();
    expect(screen.queryByText("Docker 套接字权限不足。")).not.toBeInTheDocument();
    expect(screen.queryByText("拉取最新镜像")).not.toBeInTheDocument();
  });
});
