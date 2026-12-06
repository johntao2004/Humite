import { afterEach, describe, expect, it } from "vitest";
import { api, ApiRequestError, resetDemoSystemUpdateState, setDemoSystemUpdateState } from "../../api/client";
import { defaultGrants } from "../../auth/permissions";
import { compareSemVer, isNewerSemVer, parseSemVer } from "./semver";

function signInDemo(role: "OWNER" | "ADMIN" | "MEMBER", id = `user-${role.toLowerCase()}`) {
  sessionStorage.setItem(
    "humite-demo-session",
    JSON.stringify({
      id,
      username: role.toLowerCase(),
      displayName: role,
      role,
      mustChangePassword: false,
    }),
  );
}

describe("SemVer helper & demo mode system updates API", () => {
  afterEach(() => {
    sessionStorage.clear();
    resetDemoSystemUpdateState();
  });

  it("compares SemVer 2.0.0 versions accurately including prerelease precedence and uppercase V tags", () => {
    expect(isNewerSemVer("V1.2.0", "1.0.0")).toBe(true);
    expect(isNewerSemVer("v1.1.0", "1.2.0")).toBe(false);
    expect(isNewerSemVer("v1.1.0", "1.2.0-rc.1")).toBe(false);
    expect(isNewerSemVer("v1.2.0", "1.2.0-rc.1")).toBe(true);
    expect(isNewerSemVer("v1.2.0-rc.2", "1.2.0-rc.1")).toBe(true);
    expect(isNewerSemVer("v1.2.0-rc.10", "1.2.0-rc.2")).toBe(true);
    expect(isNewerSemVer("v1.2.0-alpha.1", "1.2.0-alpha.beta")).toBe(false);
    expect(isNewerSemVer("v1.2.0+build.5", "1.2.0+build.1")).toBe(false);
    expect(parseSemVer("v01.2.0")).toBeNull();
    expect(parseSemVer("not-a-version")).toBeNull();

    const a = parseSemVer("1.2.0-rc.1")!;
    const b = parseSemVer("1.2.0")!;
    expect(compareSemVer(a, b)).toBe(-1);
  });

  it("never proposes a downgrade when running 1.2.0 or 1.2.0-rc.1 and checking on STABLE in demo mode", async () => {
    signInDemo("OWNER");

    setDemoSystemUpdateState({
      currentVersion: "1.2.0",
      settings: { autoCheckEnabled: true, channel: "STABLE", checkIntervalHours: 24 },
    });
    const afterStable = await api.checkSystemUpdates();
    expect(afterStable.updateAvailable).toBe(false);
    expect(afterStable.checkState.status).toBe("UP_TO_DATE");

    setDemoSystemUpdateState({
      currentVersion: "1.2.0-rc.1",
      settings: { autoCheckEnabled: true, channel: "STABLE", checkIntervalHours: 24 },
    });
    const afterPrereleaseUpgrade = await api.checkSystemUpdates();
    expect(afterPrereleaseUpgrade.updateAvailable).toBe(false);
    expect(afterPrereleaseUpgrade.checkState.status).toBe("UP_TO_DATE");
  });

  it("enforces demoRolePolicy view and manage permissions cleanly for ADMIN and MEMBER", async () => {
    signInDemo("MEMBER");
    await expect(api.getSystemUpdateStatus()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    await expect(api.checkSystemUpdates()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    signInDemo("ADMIN");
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
    const viewOnlyStatus = await api.getSystemUpdateStatus();
    expect(viewOnlyStatus.currentVersion).toBe("1.0.0");
    await expect(api.checkSystemUpdates()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    await expect(api.updateSystemUpdateSettings({ channel: "PRERELEASE" })).rejects.toMatchObject({ status: 403 });
    await expect(api.dismissSystemUpdate("v1.1.0")).rejects.toMatchObject({ status: 403 });
    await expect(api.triggerSystemUpgrade("v1.1.0")).rejects.toMatchObject({ status: 403 });

    sessionStorage.setItem(
      "humite-demo-role-permissions",
      JSON.stringify({
        revision: 2,
        grants: {
          OWNER: defaultGrants("OWNER"),
          ADMIN: defaultGrants("ADMIN").filter((code) => code !== "settings.updates.view" && code !== "settings.updates.manage"),
          MEMBER: defaultGrants("MEMBER"),
        },
      }),
    );
    await expect(api.getSystemUpdateStatus()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    await expect(api.getCurrentSystemUpgrade()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });

    signInDemo("MEMBER");
    sessionStorage.setItem(
      "humite-demo-role-permissions",
      JSON.stringify({
        revision: 3,
        grants: {
          OWNER: defaultGrants("OWNER"),
          ADMIN: defaultGrants("ADMIN"),
          MEMBER: [...defaultGrants("MEMBER"), "settings.updates.view", "settings.updates.manage"],
          GUEST: defaultGrants("GUEST"),
        },
      }),
    );
    const delegatedMemberStatus = await api.getSystemUpdateStatus();
    expect(delegatedMemberStatus.currentVersion).toBe("1.0.0");
  });

  it("exercises full demo update lifecycle: settings, check, dismiss validation, restricted 409, and simulated upgrade progression", async () => {
    signInDemo("OWNER");

    const updatedPolicy = await api.updateSystemUpdateSettings({ channel: "PRERELEASE", checkIntervalHours: 12 });
    expect(updatedPolicy.settings.channel).toBe("PRERELEASE");
    expect(updatedPolicy.settings.checkIntervalHours).toBe(12);

    const checkedPre = await api.checkSystemUpdates();
    expect(checkedPre.updateAvailable).toBe(true);
    expect(checkedPre.latestRelease?.tagName).toBe("v1.2.0-rc.1");

    const downgradedPolicy = await api.updateSystemUpdateSettings({ channel: "STABLE" });
    expect(downgradedPolicy.updateAvailable).toBe(false);
    expect(downgradedPolicy.latestRelease).toBeNull();
    expect(downgradedPolicy.checkState.status).toBe("UP_TO_DATE");

    const checkedStable = await api.checkSystemUpdates();
    expect(checkedStable.updateAvailable).toBe(true);
    expect(checkedStable.latestRelease?.tagName).toBe("v1.1.0");

    await expect(api.dismissSystemUpdate("not-semver!")).rejects.toMatchObject({
      status: 400,
      code: "INVALID_RELEASE_TAG",
    });
    const dismissed = await api.dismissSystemUpdate("v1.1.0");
    expect(dismissed.dismissedTag).toBe("v1.1.0");

    // Restricted demo capability throws 409 UPGRADE_ENVIRONMENT_RESTRICTED
    setDemoSystemUpdateState({
      upgradeCapability: {
        supported: false,
        mode: "RESTRICTED",
        runtime: "DOCKER",
        reasonCode: "DOCKER_SOCKET_MISSING",
        reasonMessage: "Socket missing",
        manualSteps: [{ title: "Pull", description: "Pull", command: "docker compose pull" }],
      },
    });
    let restrictedErr: unknown;
    try {
      await api.triggerSystemUpgrade("v1.1.0");
    } catch (err) {
      restrictedErr = err;
    }
    expect(restrictedErr).toBeInstanceOf(ApiRequestError);
    expect((restrictedErr as ApiRequestError).code).toBe("UPGRADE_ENVIRONMENT_RESTRICTED");

    // Capable simulated progression: CHECKING -> PULLING -> APPLYING -> RESTARTING -> SUCCEEDED
    setDemoSystemUpdateState({
      upgradeCapability: {
        supported: true,
        mode: "SIMULATED",
        runtime: "LOCAL",
        reasonCode: null,
        reasonMessage: null,
        manualSteps: [],
      },
    });
    const started = await api.triggerSystemUpgrade("v1.1.0");
    expect(started.status).toBe("CHECKING");

    const s1 = await api.getCurrentSystemUpgrade();
    expect(s1.job?.status).toBe("PULLING");
    const s2 = await api.getCurrentSystemUpgrade();
    expect(s2.job?.status).toBe("APPLYING");
    const s3 = await api.getCurrentSystemUpgrade();
    expect(s3.job?.status).toBe("RESTARTING");
    const s4 = await api.getCurrentSystemUpgrade();
    expect(s4.job?.status).toBe("SUCCEEDED");
    expect(s4.job?.progressPercent).toBe(100);

    const postUpgrade = await api.getSystemUpdateStatus();
    expect(postUpgrade.currentVersion).toBe("1.1.0");
    expect(postUpgrade.updateAvailable).toBe(false);
    expect(postUpgrade.checkState.status).toBe("UP_TO_DATE");
  });
});
