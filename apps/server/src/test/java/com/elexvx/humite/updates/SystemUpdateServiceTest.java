package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchOutcome;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchStatus;
import com.elexvx.humite.updates.GitHubReleaseClient.RemoteRelease;
import com.elexvx.humite.updates.SystemUpdateModels.AutoCheckClaim;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.SettingsUpdateCommand;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStatusView;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.mock.env.MockEnvironment;
import tools.jackson.databind.ObjectMapper;

class SystemUpdateServiceTest {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-11-23T12:00:00Z"), ZoneOffset.UTC);
    private static final HumiteUser ADMIN = new HumiteUser(
            UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
            false, OffsetDateTime.now(ZoneOffset.UTC), null, "zh-CN"
    );

    @Test
    void updateSettingsValidatesIntervalAndChannelAndClearsEtagOnChannelChange() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        SystemUpdateStateRecord initial = state(UpdateChannel.STABLE, 24, CheckStatus.IDLE, null, false);
        when(repo.ensureAndGetState()).thenReturn(initial);
        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(detector.detect(any())).thenReturn(new UpgradeCapability(false, "RESTRICTED", "DOCKER", "DOCKER_SOCKET_MISSING", "missing", List.of()));
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.findLatestJob()).thenReturn(Optional.empty());

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        assertThatThrownBy(() -> service.updateSettings(new SettingsUpdateCommand(true, "STABLE", 0), ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_CHECK_INTERVAL"));
        assertThatThrownBy(() -> service.updateSettings(new SettingsUpdateCommand(true, "STABLE", 169), ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_CHECK_INTERVAL"));
        assertThatThrownBy(() -> service.updateSettings(new SettingsUpdateCommand(true, "BETA", 24), ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_UPDATE_CHANNEL"));

        verify(repo, never()).updateSettings(anyBoolean(), any(), anyInt(), anyBoolean(), anyBoolean(), any());
        verify(audit, never()).record(any(), any(), any(), any(), any(), any(), any(), any(), any(), any());

        SystemUpdateStateRecord updated = new SystemUpdateStateRecord(
                false, UpdateChannel.PRERELEASE, 12, OffsetDateTime.now(FIXED_CLOCK), null,
                CheckStatus.IDLE, null, null, null, null,
                null, null, null, null, null, false, null, null, ADMIN.id(), OffsetDateTime.now(FIXED_CLOCK));
        when(repo.updateSettings(false, UpdateChannel.PRERELEASE, 12, true, false, ADMIN.id())).thenReturn(updated);

        SystemUpdateStatusView result = service.updateSettings(new SettingsUpdateCommand(false, "PRERELEASE", 12), ADMIN);
        assertThat(result.settings().autoCheckEnabled()).isFalse();
        assertThat(result.settings().channel()).isEqualTo(UpdateChannel.PRERELEASE);
        assertThat(result.settings().checkIntervalHours()).isEqualTo(12);
        verify(repo).updateSettings(false, UpdateChannel.PRERELEASE, 12, true, false, ADMIN.id());
        verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPDATE_SETTINGS_CHANGED"), eq("SYSTEM_UPDATE"), eq("1"),
                any(), any(), any(), any(), eq("SUCCEEDED"), anyString());
    }

    @Test
    void checkNowHandlesNewReleaseUpToDateNotModifiedErrorsAndPrereleaseMasking() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(detector.detect(any())).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.findLatestJob()).thenReturn(Optional.empty());

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        SystemUpdateStateRecord initial = state(UpdateChannel.STABLE, 24, CheckStatus.IDLE, null, false);
        when(repo.ensureAndGetState()).thenReturn(initial);

        RemoteRelease newRel = new RemoteRelease("v1.2.0", SemVer.parse("1.2.0"), "1.2.0", "notes", "https://url", false, null);
        when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"e0\""))
                .thenReturn(new FetchOutcome(FetchStatus.OK, "\"e1\"", newRel, null, null, null));
        when(repo.ensureAndGetState()).thenReturn(new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, null, null, CheckStatus.IDLE, null, null, null, "\"e0\"",
                null, null, null, null, null, false, null, null, null, null));
        when(repo.recordCheckRelease(eq(UpdateChannel.STABLE), any(), eq(CheckStatus.UPDATE_AVAILABLE), eq("\"e1\""), eq(newRel)))
                .thenReturn(state(UpdateChannel.STABLE, 24, CheckStatus.UPDATE_AVAILABLE, "v1.2.0", false));

        SystemUpdateStatusView found = service.checkNow(ADMIN);
        assertThat(found.updateAvailable()).isTrue();
        assertThat(found.latestRelease().tagName()).isEqualTo("v1.2.0");

        OffsetDateTime resetAt = OffsetDateTime.parse("2026-11-23T12:15:00Z");
        when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"e0\""))
                .thenReturn(new FetchOutcome(FetchStatus.RATE_LIMITED, "\"e0\"", null, "GITHUB_RATE_LIMITED", "429", resetAt));
        SystemUpdateStateRecord cachedWithError = new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, OffsetDateTime.now(FIXED_CLOCK), null,
                CheckStatus.RATE_LIMITED, "GITHUB_RATE_LIMITED", "GitHub API rate limit reached", resetAt, "\"e0\"",
                "v1.2.0", "1.2.0", "1.2.0", "notes", "https://url", false, null, null, null, null);
        when(repo.recordCheckError(eq(UpdateChannel.STABLE), any(), eq(CheckStatus.RATE_LIMITED), eq("GITHUB_RATE_LIMITED"), anyString(), eq(resetAt)))
                .thenReturn(cachedWithError);

        SystemUpdateStatusView rateLimited = service.checkNow(ADMIN);
        assertThat(rateLimited.checkState().status()).isEqualTo(CheckStatus.RATE_LIMITED);
        assertThat(rateLimited.checkState().rateLimitResetAt()).isEqualTo(resetAt);
        assertThat(rateLimited.latestRelease().tagName()).isEqualTo("v1.2.0");

        // Prerelease cached while channel is STABLE is masked in status()
        when(repo.ensureAndGetState()).thenReturn(state(UpdateChannel.STABLE, 24, CheckStatus.UP_TO_DATE, "v1.3.0-rc.1", true));
        SystemUpdateStatusView masked = service.status();
        assertThat(masked.updateAvailable()).isFalse();
        assertThat(masked.latestRelease()).isNull();
    }

    @Test
    void scheduledCheckClaimsLeaseOnceAndReleasesOnException() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        when(repo.tryClaimAutoCheck(any(), any())).thenReturn(Optional.empty());
        service.runScheduledCheckIfDue();
        verify(releaseClient, never()).fetchLatest(any(), any());

        when(repo.tryClaimAutoCheck(any(), any())).thenReturn(Optional.of(new AutoCheckClaim(UpdateChannel.STABLE, "\"e1\"")));
        when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"e1\"")).thenThrow(new IllegalStateException("boom"));

        assertThatThrownBy(service::runScheduledCheckIfDue).isInstanceOf(IllegalStateException.class);
        verify(repo).releaseAutoCheckLease();
    }

    @Test
    void dismissValidatesTagAndReconcileAfterStartupTransitionsMatchingJobOnce() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.2.0");
        when(versionProvider.currentSemVer()).thenReturn(SemVer.parse("1.2.0"));
        when(detector.detect(any())).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        when(repo.findLatestJob()).thenReturn(Optional.empty());

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        assertThatThrownBy(() -> service.dismiss("  ", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_RELEASE_TAG"));

        when(repo.dismissTag("v1.2.0", ADMIN.id())).thenReturn(state(UpdateChannel.STABLE, 24, CheckStatus.UP_TO_DATE, "v1.2.0", false));
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        service.dismiss(" v1.2.0 ", ADMIN);
        verify(repo).dismissTag("v1.2.0", ADMIN.id());
        verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPDATE_DISMISSED"), eq("SYSTEM_UPDATE"), eq("v1.2.0"),
                any(), any(), any(), eq("v1.2.0"), eq("SUCCEEDED"), anyString());

        UUID jobId = UUID.randomUUID();
        UpgradeJobView restartingJob = new UpgradeJobView(
                jobId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.DOCKER_SOCKET,
                UpgradeJobStatus.RESTARTING, "RESTARTING", 95, "restarting", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.findActiveJob()).thenReturn(Optional.of(restartingJob));
        when(repo.transitionInFlightToSucceeded(eq(jobId), anyString())).thenReturn(true);

        service.reconcileAfterStartup();
        verify(repo).transitionInFlightToSucceeded(eq(jobId), anyString());
        verify(repo).markUpToDateIfMatchesTarget("v1.2.0");
        verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPGRADE_COMPLETED"), eq("SYSTEM_UPDATE"), eq(jobId.toString()),
                any(), any(), eq("1.0.0"), eq("1.2.0"), eq("SUCCEEDED"), anyString());
    }

    @Test
    void reconcileAfterStartupSkipsWorkerOnlyProfileAndApplyingDockerSocketJobs() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentSemVer()).thenReturn(SemVer.parse("1.2.0"));

        MockEnvironment workerOnlyEnv = new MockEnvironment();
        workerOnlyEnv.setActiveProfiles("worker");
        var workerService = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK, workerOnlyEnv);

        workerService.reconcileAfterStartup();
        verify(repo, never()).findActiveJob();
        verify(repo, never()).transitionInFlightToSucceeded(any(), anyString());

        MockEnvironment apiEnv = new MockEnvironment();
        apiEnv.setActiveProfiles("api");
        var apiService = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK, apiEnv);

        UUID jobId = UUID.randomUUID();
        UpgradeJobView applyingDockerJob = new UpgradeJobView(
                jobId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.DOCKER_SOCKET,
                UpgradeJobStatus.APPLYING, "APPLYING", 75, "applying", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.findActiveJob()).thenReturn(Optional.of(applyingDockerJob));

        apiService.reconcileAfterStartup();
        verify(repo).findActiveJob();
        verify(repo, never()).transitionInFlightToSucceeded(any(), anyString());

        MockEnvironment dualEnv = new MockEnvironment();
        dualEnv.setActiveProfiles("api", "worker");
        var dualService = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK, dualEnv);
        UpgradeJobView restartingDockerJob = new UpgradeJobView(
                jobId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.DOCKER_SOCKET,
                UpgradeJobStatus.RESTARTING, "RESTARTING", 95, "restarting", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.findActiveJob()).thenReturn(Optional.of(restartingDockerJob));
        when(repo.transitionInFlightToSucceeded(eq(jobId), anyString())).thenReturn(true);

        dualService.reconcileAfterStartup();
        verify(repo).transitionInFlightToSucceeded(eq(jobId), anyString());
    }

    @Test
    void reconcileAfterStartupMarksOrphanedOrIncompleteJobsFailedAndUnblocksFutureUpgrades() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(versionProvider.currentSemVer()).thenReturn(SemVer.parse("1.0.0"));

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        for (UpgradeJobStatus stuckStatus : List.of(
                UpgradeJobStatus.PENDING, UpgradeJobStatus.CHECKING, UpgradeJobStatus.PULLING)) {
            UUID id = UUID.randomUUID();
            UpgradeJobView stuck = new UpgradeJobView(
                    id, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.DOCKER_SOCKET,
                    stuckStatus, stuckStatus.name(), 45, "stuck", null, null, List.of(), ADMIN.id(),
                    OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
            when(repo.findActiveJob()).thenReturn(Optional.of(stuck));
            when(repo.completeJob(eq(id), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(45), anyString(),
                    eq("UPGRADE_INTERRUPTED"), anyString(), eq(null))).thenReturn(true);

            service.reconcileAfterStartup();
            verify(repo).completeJob(eq(id), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(45), anyString(),
                    eq("UPGRADE_INTERRUPTED"), anyString(), eq(null));
            verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPGRADE_FAILED"), eq("SYSTEM_UPDATE"), eq(id.toString()),
                    any(), any(), eq("1.0.0"), eq("1.2.0"), eq("FAILED"), anyString());
        }

        // RESTARTING where old version came back up -> UPGRADE_RESTART_INCOMPLETE
        UUID incompleteId = UUID.randomUUID();
        UpgradeJobView incomplete = new UpgradeJobView(
                incompleteId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.DOCKER_SOCKET,
                UpgradeJobStatus.RESTARTING, "RESTARTING", 95, "restarting", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.findActiveJob()).thenReturn(Optional.of(incomplete));
        when(repo.completeJob(eq(incompleteId), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(95), anyString(),
                eq("UPGRADE_RESTART_INCOMPLETE"), anyString(), eq(null))).thenReturn(true);

        service.reconcileAfterStartup();
        verify(repo).completeJob(eq(incompleteId), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(95), anyString(),
                eq("UPGRADE_RESTART_INCOMPLETE"), anyString(), eq(null));

        // LOCAL_COMMAND in APPLYING when runningSemVer >= targetSemVer transitions to SUCCEEDED
        when(versionProvider.currentVersion()).thenReturn("1.2.0");
        when(versionProvider.currentSemVer()).thenReturn(SemVer.parse("1.2.0"));
        UUID localId = UUID.randomUUID();
        UpgradeJobView localApplying = new UpgradeJobView(
                localId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.LOCAL_COMMAND,
                UpgradeJobStatus.APPLYING, "APPLYING", 75, "applying", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.findActiveJob()).thenReturn(Optional.of(localApplying));
        when(repo.transitionInFlightToSucceeded(eq(localId), anyString())).thenReturn(true);

        service.reconcileAfterStartup();
        verify(repo).transitionInFlightToSucceeded(eq(localId), anyString());
        verify(repo).markUpToDateIfMatchesTarget("v1.2.0");

        // triggerUpgrade marks newly created PENDING job FAILED if executeAsync throws RuntimeException
        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.ensureAndGetState()).thenReturn(state(UpdateChannel.STABLE, 24, CheckStatus.UPDATE_AVAILABLE, "v1.2.0", false));
        when(detector.detect("v1.2.0")).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        UUID pendingId = UUID.randomUUID();
        UpgradeJobView pending = new UpgradeJobView(
                pendingId, "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE, UpgradeStrategy.SIMULATED,
                UpgradeJobStatus.PENDING, "PENDING", 0, "pending", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
        when(repo.createActiveJob(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(pending);
        org.mockito.Mockito.doThrow(new IllegalStateException("queue full")).when(executor).executeAsync(any(), any());

        assertThatThrownBy(() -> service.triggerUpgrade("v1.2.0", ADMIN)).isInstanceOf(IllegalStateException.class);
        verify(repo).completeJob(eq(pendingId), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(0), anyString(),
                eq("UPGRADE_DISPATCH_FAILED"), eq("queue full"), eq(null));
    }

    @Test
    void statusProjectsUpToDateWhenVersionMatchesLatestCheckNowRaceDiscardsStaleChannelAndDismissValidatesSemVer()
            throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.2.0");
        when(detector.detect(any())).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.findLatestJob()).thenReturn(Optional.empty());

        AtomicReference<SystemUpdateStateRecord> currentState = new AtomicReference<>(
                state(UpdateChannel.PRERELEASE, 24, CheckStatus.UPDATE_AVAILABLE, "v1.2.0", false));
        when(repo.ensureAndGetState()).thenAnswer(inv -> currentState.get());

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        // Stale UPDATE_AVAILABLE in DB with running version == 1.2.0 projects UP_TO_DATE
        SystemUpdateStatusView projected = service.status();
        assertThat(projected.updateAvailable()).isFalse();
        assertThat(projected.checkState().status()).isEqualTo(CheckStatus.UP_TO_DATE);

        // dismiss rejects non-SemVer & oversized tags
        assertThatThrownBy(() -> service.dismiss("not-a-semver!", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_RELEASE_TAG"));
        assertThatThrownBy(() -> service.dismiss("v1.0.0-" + "x".repeat(100), ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("INVALID_RELEASE_TAG"));

        // Concurrent checkNow (PRERELEASE) vs updateSettings (PRERELEASE -> STABLE)
        CountDownLatch fetchStarted = new CountDownLatch(1);
        CountDownLatch allowFetchReturn = new CountDownLatch(1);
        RemoteRelease preRelease = new RemoteRelease(
                "v1.3.0-rc.1", SemVer.parse("1.3.0-rc.1"), "1.3.0-rc.1", "rc", "https://example.com", true, null);
        when(releaseClient.fetchLatest(eq(UpdateChannel.PRERELEASE), any())).thenAnswer(inv -> {
            fetchStarted.countDown();
            allowFetchReturn.await(3, TimeUnit.SECONDS);
            return new FetchOutcome(FetchStatus.OK, "\"pre-etag\"", preRelease, null, null, null);
        });
        when(repo.updateSettings(true, UpdateChannel.STABLE, 24, true, false, ADMIN.id())).thenAnswer(inv -> {
            SystemUpdateStateRecord next = state(UpdateChannel.STABLE, 24, CheckStatus.UP_TO_DATE, null, false);
            currentState.set(next);
            return next;
        });

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            Future<SystemUpdateStatusView> checkFuture = pool.submit(() -> service.checkNow(ADMIN));
            assertThat(fetchStarted.await(3, TimeUnit.SECONDS)).isTrue();

            SystemUpdateStatusView settingsView = service.updateSettings(new SettingsUpdateCommand(true, "STABLE", 24), ADMIN);
            assertThat(settingsView.settings().channel()).isEqualTo(UpdateChannel.STABLE);
            allowFetchReturn.countDown();

            SystemUpdateStatusView checkView = checkFuture.get(3, TimeUnit.SECONDS);
            assertThat(checkView.settings().channel()).isEqualTo(UpdateChannel.STABLE);
            assertThat(checkView.updateAvailable()).isFalse();
            verify(repo, never()).recordCheckRelease(any(), any(), any(), any(), any());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void checkNowPersistsRawDiagnosticAndStatusResolvesErrorDetailPerLocale() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(detector.detect(any())).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.findLatestJob()).thenReturn(Optional.empty());

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        try {
            LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
            SystemUpdateStateRecord initial = state(UpdateChannel.STABLE, 24, CheckStatus.UP_TO_DATE, null, false);
            when(repo.ensureAndGetState()).thenReturn(initial);
            when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"e0\""))
                    .thenReturn(new FetchOutcome(
                            FetchStatus.UNAVAILABLE, "\"e0\"", null, "GITHUB_HTTP_502", "GitHub API returned HTTP 502", null));

            SystemUpdateStateRecord stored502 = stateWithError(
                    CheckStatus.UNAVAILABLE, "GITHUB_HTTP_502", "GitHub API returned HTTP 502", null);
            when(repo.recordCheckError(
                    eq(UpdateChannel.STABLE),
                    any(),
                    eq(CheckStatus.UNAVAILABLE),
                    eq("GITHUB_HTTP_502"),
                    eq("GitHub API returned HTTP 502"),
                    eq(null)))
                    .thenReturn(stored502);

            SystemUpdateStatusView checkedZh = service.checkNow(ADMIN);
            verify(repo).recordCheckError(
                    eq(UpdateChannel.STABLE),
                    any(),
                    eq(CheckStatus.UNAVAILABLE),
                    eq("GITHUB_HTTP_502"),
                    eq("GitHub API returned HTTP 502"),
                    eq(null));
            assertThat(checkedZh.checkState().errorDetail())
                    .isEqualTo("GitHub Releases 返回了异常状态码（HTTP 502）。");

            // Blank raw errorDetail falls back to errorStatus.name() when persisting
            when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"e0\""))
                    .thenReturn(new FetchOutcome(FetchStatus.TIMEOUT, "\"e0\"", null, "GITHUB_TIMEOUT", "   ", null));
            SystemUpdateStateRecord storedTimeout = stateWithError(
                    CheckStatus.TIMEOUT, "GITHUB_TIMEOUT", "TIMEOUT", null);
            when(repo.recordCheckError(
                    eq(UpdateChannel.STABLE),
                    any(),
                    eq(CheckStatus.TIMEOUT),
                    eq("GITHUB_TIMEOUT"),
                    eq("TIMEOUT"),
                    eq(null)))
                    .thenReturn(storedTimeout);
            SystemUpdateStatusView timeoutZh = service.checkNow(ADMIN);
            verify(repo).recordCheckError(
                    eq(UpdateChannel.STABLE),
                    any(),
                    eq(CheckStatus.TIMEOUT),
                    eq("GITHUB_TIMEOUT"),
                    eq("TIMEOUT"),
                    eq(null));
            assertThat(timeoutZh.checkState().errorDetail())
                    .isEqualTo("连接 GitHub Releases 服务超时，请检查网络后重试。");

            record ErrorCase(
                    CheckStatus status,
                    String errorCode,
                    String staleDetail,
                    String expectedEn,
                    String expectedZh) {
            }
            List<ErrorCase> cases = List.of(
                    new ErrorCase(
                            CheckStatus.RATE_LIMITED,
                            "GITHUB_RATE_LIMITED",
                            "stale text",
                            "GitHub API rate limit reached. Please try again later.",
                            "GitHub API 请求达到限流上限，请稍后再试。"),
                    new ErrorCase(
                            CheckStatus.TIMEOUT,
                            "GITHUB_TIMEOUT",
                            "stale text",
                            "Timed out connecting to GitHub Releases. Please check network connectivity and retry.",
                            "连接 GitHub Releases 服务超时，请检查网络后重试。"),
                    new ErrorCase(
                            CheckStatus.INVALID_RESPONSE,
                            "GITHUB_INVALID_JSON",
                            "stale text",
                            "GitHub Releases returned malformed JSON that could not be parsed.",
                            "GitHub Releases 返回了无法解析的响应格式。"),
                    new ErrorCase(
                            CheckStatus.INVALID_RESPONSE,
                            "GITHUB_RESPONSE_TOO_LARGE",
                            "stale text",
                            "GitHub Releases response exceeded the safety size limit.",
                            "GitHub Releases 响应体积超出安全限制。"),
                    new ErrorCase(
                            CheckStatus.INVALID_RESPONSE,
                            "GITHUB_INVALID_PAYLOAD",
                            "stale text",
                            "GitHub Releases returned an unexpected payload structure.",
                            "GitHub Releases 返回的数据结构不符合预期。"),
                    new ErrorCase(
                            CheckStatus.INVALID_RESPONSE,
                            null,
                            "stale text",
                            "GitHub Releases returned an unexpected payload structure.",
                            "GitHub Releases 返回的数据结构不符合预期。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_HTTP_502",
                            "GitHub API returned HTTP 502",
                            "GitHub Releases returned an unexpected HTTP status (502).",
                            "GitHub Releases 返回了异常状态码（HTTP 502）。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_CONFIG_INVALID",
                            "stale text",
                            "Unable to reach GitHub Releases right now. Please try again later.",
                            "暂时无法访问 GitHub Releases 服务，请稍后重试。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_INTERRUPTED",
                            "stale text",
                            "Unable to reach GitHub Releases right now. Please try again later.",
                            "暂时无法访问 GitHub Releases 服务，请稍后重试。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_UNREACHABLE",
                            "stale text",
                            "Unable to reach GitHub Releases right now. Please try again later.",
                            "暂时无法访问 GitHub Releases 服务，请稍后重试。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_UNAVAILABLE",
                            "stale text",
                            "Unable to reach GitHub Releases right now. Please try again later.",
                            "暂时无法访问 GitHub Releases 服务，请稍后重试。"),
                    new ErrorCase(
                            CheckStatus.UNAVAILABLE,
                            "GITHUB_HTTP_",
                            "stale text",
                            "Unable to reach GitHub Releases right now. Please try again later.",
                            "暂时无法访问 GitHub Releases 服务，请稍后重试。"),
                    new ErrorCase(CheckStatus.IDLE, "GITHUB_RATE_LIMITED", "stale leak", null, null),
                    new ErrorCase(CheckStatus.UP_TO_DATE, "GITHUB_TIMEOUT", "stale leak", null, null),
                    new ErrorCase(CheckStatus.UPDATE_AVAILABLE, "GITHUB_UNAVAILABLE", "stale leak", null, null)
            );

            for (ErrorCase item : cases) {
                when(repo.ensureAndGetState()).thenReturn(
                        stateWithError(item.status(), item.errorCode(), item.staleDetail(), "v1.2.0"));

                LocaleContextHolder.setLocale(Locale.ENGLISH);
                assertThat(service.status().checkState().errorDetail())
                        .as("en for %s/%s", item.status(), item.errorCode())
                        .isEqualTo(item.expectedEn());

                LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
                assertThat(service.status().checkState().errorDetail())
                        .as("zh-CN for %s/%s", item.status(), item.errorCode())
                        .isEqualTo(item.expectedZh());
            }
        } finally {
            LocaleContextHolder.resetLocaleContext();
        }
    }

    private static SystemUpdateStateRecord stateWithError(
            CheckStatus status, String errorCode, String errorDetail, String latestTag) {
        return new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, OffsetDateTime.now(FIXED_CLOCK), null, status, errorCode, errorDetail,
                null, "\"e0\"", latestTag,
                latestTag == null ? null : SemVer.tryParse(latestTag).map(SemVer::normalized).orElse(latestTag),
                latestTag, "notes", "https://example.com", false, null, null, null, OffsetDateTime.now(FIXED_CLOCK));
    }

    private static SystemUpdateStateRecord state(
            UpdateChannel channel, int intervalHours, CheckStatus status, String latestTag, boolean prerelease) {
        return new SystemUpdateStateRecord(
                true, channel, intervalHours, OffsetDateTime.now(FIXED_CLOCK), null, status, null, null, null, "\"e0\"",
                latestTag, latestTag == null ? null : SemVer.tryParse(latestTag).map(SemVer::normalized).orElse(latestTag),
                latestTag, "notes", "https://example.com", prerelease, null, null, null, OffsetDateTime.now(FIXED_CLOCK));
    }
}
