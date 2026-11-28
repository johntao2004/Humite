import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, resetDemoSystemUpdateState } from "../api/client";
import { defaultGrants } from "../auth/permissions";
import type { SystemUpdateStatusView } from "../domain/types";
import { TestProviders } from "../test/TestProviders";
import { AdminUpdateBanner } from "./AdminUpdateBanner";

const authState = vi.hoisted(() => ({
  signedIn: true,
  role: "OWNER" as "OWNER" | "ADMIN" | "MEMBER",
  id: "user-owner",
}));

vi.mock("../auth/AuthContext", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../auth/AuthContext")>();
  return {
    ...actual,
    useAuth: () => ({
      user: authState.signedIn
        ? {
          id: authState.id,
          username: authState.role.toLowerCase(),
          displayName: authState.role,
          role: authState.role,
          mustChangePassword: false,
        }
        : null,
      logout: vi.fn(),
      ready: true,
    }),
  };
});

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.hash}</div>;
}

function makeAvailableStatus(overrides: Partial<SystemUpdateStatusView> = {}): SystemUpdateStatusView {
  return {
    currentVersion: "1.0.0",
    settings: { autoCheckEnabled: true, channel: "STABLE", checkIntervalHours: 24 },
    checkState: {
      status: "UPDATE_AVAILABLE",
      lastCheckedAt: "2026-11-23T10:00:00Z",
      errorCode: null,
      errorDetail: null,
      rateLimitResetAt: null,
    },
    updateAvailable: true,
    latestRelease: {
      tagName: "v1.2.0",
      version: "1.2.0",
      name: "Humite 1.2.0",
      body: "## Changes\n- Added update alerts\n<script>alert(1)</script>",
      htmlUrl: "https://github.com/johntao2004/Humite/releases/tag/v1.2.0",
      prerelease: false,
      publishedAt: "2026-11-23T09:00:00Z",
    },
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
    ...overrides,
  };
}

function renderBanner(locale: "zh-CN" | "en" = "zh-CN") {
  return render(
    <TestProviders initialPath="/library" locale={locale}>
      <Routes>
        <Route path="*" element={<><AdminUpdateBanner /><LocationProbe /></>} />
      </Routes>
    </TestProviders>,
  );
}

describe("AdminUpdateBanner", () => {
  beforeEach(() => {
    sessionStorage.clear();
    resetDemoSystemUpdateState();
    authState.signedIn = true;
    authState.role = "OWNER";
    authState.id = "user-owner";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("never queries system updates or renders banner for anonymous, MEMBER, or view-revoked ADMIN", () => {
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus");

    authState.signedIn = false;
    const anon = renderBanner();
    expect(statusSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    anon.unmount();

    authState.signedIn = true;
    authState.role = "MEMBER";
    authState.id = "user-member";
    const member = renderBanner();
    expect(statusSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    member.unmount();

    authState.role = "ADMIN";
    authState.id = "user-admin";
    sessionStorage.setItem(
      "humite-demo-role-permissions",
      JSON.stringify({
        revision: 1,
        grants: {
          OWNER: defaultGrants("OWNER"),
          ADMIN: defaultGrants("ADMIN").filter((code) => code !== "settings.updates.view"),
          MEMBER: defaultGrants("MEMBER"),
        },
      }),
    );
    renderBanner();
    expect(statusSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("renders banner with prerelease tag, opens sanitized release notes modal, and navigates to settings", async () => {
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(
      makeAvailableStatus({
        latestRelease: {
          tagName: "v1.3.0-rc.1",
          version: "1.3.0-rc.1",
          name: "Humite 1.3.0-rc.1",
          body: "## RC Notes\n- New feature\n<script>alert('xss')</script>",
          htmlUrl: "https://github.com/johntao2004/Humite/releases/tag/v1.3.0-rc.1",
          prerelease: true,
          publishedAt: "2026-11-23T09:00:00Z",
        },
      }),
    );

    renderBanner("zh-CN");

    expect(await screen.findByText("发现新版本 1.3.0-rc.1（当前 1.0.0）")).toBeInTheDocument();
    expect(screen.getByText("预发布版")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "查看更新" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("RC Notes");
    expect(dialog.querySelector("script")).toBeNull();
    expect(screen.getByRole("link", { name: "在 GitHub 查看" })).toHaveAttribute(
      "href",
      "https://github.com/johntao2004/Humite/releases/tag/v1.3.0-rc.1",
    );

    fireEvent.click(screen.getAllByRole("button", { name: "前往系统更新" }).at(-1)!);
    await waitFor(() => {
      expect(screen.getByTestId("location")).toHaveTextContent("/settings#system/updates");
    });
  });

  it("dismisses via backend API for managers and re-appears only when a newer tag arrives", async () => {
    const base = makeAvailableStatus();
    const getSpy = vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(base);
    const dismissSpy = vi.spyOn(api, "dismissSystemUpdate").mockResolvedValue({
      ...base,
      dismissedTag: "v1.2.0",
    });

    const first = renderBanner();
    expect(await screen.findByText("发现新版本 1.2.0（当前 1.0.0）")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "忽略此版本" }));
    await waitFor(() => expect(dismissSpy).toHaveBeenCalledWith("v1.2.0"));
    await waitFor(() => {
      expect(screen.queryByText("发现新版本 1.2.0（当前 1.0.0）")).not.toBeInTheDocument();
    });
    first.unmount();

    getSpy.mockResolvedValue({
      ...base,
      dismissedTag: "v1.2.0",
      latestRelease: { ...base.latestRelease!, tagName: "v1.4.0", version: "1.4.0" },
    });
    renderBanner();
    expect(await screen.findByText("发现新版本 1.4.0（当前 1.0.0）")).toBeInTheDocument();
  });

  it("keeps banner visible and shows error alert when POST /dismiss fails", async () => {
    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(makeAvailableStatus());
    const dismissSpy = vi.spyOn(api, "dismissSystemUpdate").mockRejectedValue(new Error("Dismiss failed"));

    renderBanner("en");
    expect(await screen.findByText("New version 1.2.0 available (current: 1.0.0)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(dismissSpy).toHaveBeenCalledWith("v1.2.0"));
    expect(await screen.findByText("Dismiss failed")).toBeInTheDocument();
    expect(screen.getByText("New version 1.2.0 available (current: 1.0.0)")).toBeInTheDocument();
  });

  it("falls back to local per-user dismissal for view-only admins without calling dismiss API", async () => {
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

    vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(makeAvailableStatus());
    const dismissSpy = vi.spyOn(api, "dismissSystemUpdate");

    renderBanner("en");
    expect(await screen.findByText("New version 1.2.0 available (current: 1.0.0)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(screen.queryByText("New version 1.2.0 available (current: 1.0.0)")).not.toBeInTheDocument();
    });
    expect(dismissSpy).not.toHaveBeenCalled();
  });

  it("suppresses unsafe GitHub URLs, shows empty release notes fallback, and re-surfaces locally dismissed banner for newer tags", async () => {
    authState.role = "ADMIN";
    authState.id = "user-admin-ro-2";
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

    const base = makeAvailableStatus({
      latestRelease: {
        tagName: "v1.2.0",
        version: "1.2.0",
        name: "Humite 1.2.0",
        body: null,
        htmlUrl: "javascript:alert(1)",
        prerelease: false,
        publishedAt: null,
      },
    });
    const statusSpy = vi.spyOn(api, "getSystemUpdateStatus").mockResolvedValue(base);

    const first = renderBanner("en");
    expect(await screen.findByText("New version 1.2.0 available (current: 1.0.0)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "View update" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("No release notes were provided for this release.");
    expect(screen.queryByRole("link", { name: "View on GitHub" })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button", { name: "Close" }).at(-1)!);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => {
      expect(screen.queryByText("New version 1.2.0 available (current: 1.0.0)")).not.toBeInTheDocument();
    });
    first.unmount();

    // Newer tag supersedes local per-user dismissal
    statusSpy.mockResolvedValue({
      ...base,
      latestRelease: { ...base.latestRelease!, tagName: "v1.4.0", version: "1.4.0" },
    });
    renderBanner("en");
    expect(await screen.findByText("New version 1.4.0 available (current: 1.0.0)")).toBeInTheDocument();
  });
});
