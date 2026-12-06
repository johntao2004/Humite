package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.StandardProtocolFamily;
import java.net.UnixDomainSocketAddress;
import java.nio.ByteBuffer;
import java.nio.channels.ServerSocketChannel;
import java.nio.channels.SocketChannel;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.InOrder;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class SystemUpdateUpgradeTest {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-11-23T12:00:00Z"), ZoneOffset.UTC);
    private static final HumiteUser ADMIN = new HumiteUser(
            UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
            false, OffsetDateTime.now(ZoneOffset.UTC), null, "zh-CN"
    );

    @Test
    void triggerUpgradeRejectsWhenNoUpdateAvailableOrAlreadyInProgress() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.2.0");
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.ensureAndGetState()).thenReturn(stateWithRelease("v1.2.0", false));

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        assertThatThrownBy(() -> service.triggerUpgrade("v1.2.0", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("UPDATE_NOT_AVAILABLE"));

        when(repo.ensureAndGetState()).thenReturn(stateWithRelease("v1.3.0", false));
        assertThatThrownBy(() -> service.triggerUpgrade("v1.4.0", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("UPDATE_NOT_AVAILABLE"));

        UpgradeJobView active = job(UpgradeStrategy.SIMULATED, UpgradeJobStatus.PULLING, "v1.3.0");
        when(repo.findActiveJob()).thenReturn(Optional.of(active));
        assertThatThrownBy(() -> service.triggerUpgrade("v1.3.0", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("UPGRADE_ALREADY_IN_PROGRESS"));

        verifyNoInteractions(executor);
    }

    @Test
    void triggerUpgradeAbortsSafelyInRestrictedEnvironmentWithBlockedJobAndManualSteps() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var executor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.ensureAndGetState()).thenReturn(stateWithRelease("v1.2.0", false));

        List<ManualUpgradeStep> steps = List.of(
                new ManualUpgradeStep("Pull", "Pull image", "docker compose pull app worker")
        );
        UpgradeCapability restricted = new UpgradeCapability(
                false, "RESTRICTED", "DOCKER", "DOCKER_SOCKET_MISSING", "Socket not mounted", steps);
        when(detector.detect("v1.2.0")).thenReturn(restricted);

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, executor, audit,
                HumiteMessages.defaultInstance(), new ObjectMapper(), FIXED_CLOCK);

        assertThatThrownBy(() -> service.triggerUpgrade("v1.2.0", ADMIN))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> {
                    ApiException apiEx = (ApiException) ex;
                    assertThat(apiEx.code()).isEqualTo("UPGRADE_ENVIRONMENT_RESTRICTED");
                    assertThat(apiEx.properties()).containsEntry("reasonCode", "DOCKER_SOCKET_MISSING");
                    assertThat(apiEx.properties()).containsEntry("manualSteps", steps);
                });

        verify(repo).recordBlockedJob(
                "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE,
                "DOCKER_SOCKET_MISSING", "Socket not mounted", steps, ADMIN.id());
        verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPGRADE_BLOCKED"), eq("SYSTEM_UPDATE"), eq("v1.2.0"),
                any(), any(), eq("1.0.0"), eq("1.2.0"), eq("BLOCKED"), anyString());
        verifyNoInteractions(executor);
    }

    @Test
    void defaultUpgradeExecutorExecutesSimulatedLifecycleInOrder() {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeJobView pending = job(UpgradeStrategy.SIMULATED, UpgradeJobStatus.PENDING, "v1.2.0");
        UpgradeCapability simCap = new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of());
        when(detector.detect("v1.2.0")).thenReturn(simCap);

        var executor = new DefaultUpgradeExecutor(
                Runnable::run, props("simulated", "", "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "app-host"
        );

        executor.executeAsync(pending, simCap);

        InOrder order = inOrder(repo, audit);
        order.verify(repo).updateJobProgress(eq(pending.id()), eq(UpgradeJobStatus.CHECKING), eq("CHECKING"), eq(15), anyString());
        order.verify(repo).updateJobProgress(eq(pending.id()), eq(UpgradeJobStatus.PULLING), eq("PULLING"), eq(45), anyString());
        order.verify(repo).updateJobProgress(eq(pending.id()), eq(UpgradeJobStatus.APPLYING), eq("APPLYING"), eq(75), anyString());
        order.verify(repo).updateJobProgress(eq(pending.id()), eq(UpgradeJobStatus.RESTARTING), eq("RESTARTING"), eq(95), anyString());
        order.verify(repo).completeJob(eq(pending.id()), eq(UpgradeJobStatus.SUCCEEDED), eq("SUCCEEDED"), eq(100),
                anyString(), eq(null), eq(null), eq(null));
        order.verify(audit).record(eq(ADMIN.id()), eq("SYSTEM_UPGRADE_COMPLETED"), eq("SYSTEM_UPDATE"),
                eq(pending.id().toString()), any(), any(), eq("1.0.0"), eq("1.2.0"), eq("SUCCEEDED"), eq("{}"));
    }

    @Test
    void defaultUpgradeExecutorLocalCommandValidatesTagAndHandlesExitCodes(@TempDir Path tempDir) throws Exception {
        Path marker = tempDir.resolve("invoked.txt");
        Path okScript = tempDir.resolve("upgrade-ok.sh");
        Files.writeString(okScript, "#!/bin/sh\nprintf '%s|%s' \"$1\" \"$HUMITE_TARGET_TAG\" > \"" + marker + "\"\nexit 0\n");
        okScript.toFile().setExecutable(true);

        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability cmdCap = new UpgradeCapability(true, "LOCAL_COMMAND", "LOCAL", null, null, List.of());

        UpgradeJobView unsafeJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "v1.2.0;id");
        when(detector.detect("v1.2.0;id")).thenReturn(cmdCap);
        var executorOk = new DefaultUpgradeExecutor(
                Runnable::run, props("command", okScript.toString(), "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        executorOk.executeAsync(unsafeJob, cmdCap);
        verify(repo).completeJob(eq(unsafeJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(0),
                anyString(), eq("INVALID_RELEASE_TAG"), anyString(), eq(null));
        assertThat(Files.exists(marker)).isFalse();

        UpgradeJobView validJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "v1.2.0");
        when(detector.detect("v1.2.0")).thenReturn(cmdCap);
        executorOk.executeAsync(validJob, cmdCap);
        assertThat(Files.readString(marker)).isEqualTo("v1.2.0|v1.2.0");
        verify(repo).completeJob(eq(validJob.id()), eq(UpgradeJobStatus.SUCCEEDED), eq("SUCCEEDED"), eq(100),
                anyString(), eq(null), eq(null), eq(null));

        Path failScript = tempDir.resolve("upgrade-fail.sh");
        Files.writeString(failScript, "#!/bin/sh\necho 'permission denied on jar' >&2\nexit 2\n");
        failScript.toFile().setExecutable(true);
        var executorFail = new DefaultUpgradeExecutor(
                Runnable::run, props("command", failScript.toString(), "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        UpgradeJobView failJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "v1.2.0");
        executorFail.executeAsync(failJob, cmdCap);
        verify(repo).completeJob(eq(failJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(75),
                anyString(), eq("UPGRADE_COMMAND_FAILED"), eq("Exit code 2: permission denied on jar"), eq(null));
    }

    @Test
    void defaultUpgradeExecutorDockerSocketReplacesWorkerAndSpawnsHelperViaUds(@TempDir Path tempDir) throws Exception {
        Path socketPath = tempDir.resolve("docker.sock");
        List<String> requests = new ArrayList<>();
        AtomicReference<String> helperCreateBody = new AtomicReference<>();

        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(socketPath));
            Thread daemonThread = startMockDockerDaemon(server, requests, helperCreateBody);

            var repo = mock(SystemUpdateRepository.class);
            var detector = mock(UpdateEnvironmentDetector.class);
            var audit = mock(AuditService.class);
            UpgradeCapability dockerCap = new UpgradeCapability(true, "DOCKER_SOCKET", "DOCKER", null, null, List.of());
            UpgradeJobView dockerJob = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            when(detector.detect("v1.2.0")).thenReturn(dockerCap);

            var executor = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", socketPath.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> "app123"
            );

            executor.executeAsync(dockerJob, dockerCap);
            daemonThread.join(3000L);

            InOrder order = inOrder(repo);
            order.verify(repo).updateJobProgress(eq(dockerJob.id()), eq(UpgradeJobStatus.CHECKING), eq("CHECKING"), eq(15), anyString());
            order.verify(repo).updateJobProgress(eq(dockerJob.id()), eq(UpgradeJobStatus.PULLING), eq("PULLING"), eq(45), anyString());
            order.verify(repo).updateJobProgress(eq(dockerJob.id()), eq(UpgradeJobStatus.APPLYING), eq("APPLYING"), eq(75), anyString());
            order.verify(repo).updateJobProgress(eq(dockerJob.id()), eq(UpgradeJobStatus.RESTARTING), eq("RESTARTING"), eq(95), anyString());
            verify(repo, never()).completeJob(any(), eq(UpgradeJobStatus.FAILED), anyString(), anyInt(), anyString(), any(), any(), any());

            assertThat(requests).contains(
                    "GET /_ping",
                    "GET /containers/app123/json",
                    "POST /images/create?fromImage=ghcr.io%2Fjohntao2004%2Fhumite&tag=v1.2.0",
                    "GET /containers/json?all=true",
                    "GET /containers/worker456/json",
                    "POST /containers/worker456/stop?t=15",
                    "POST /containers/create?name=humite-worker",
                    "POST /containers/new-worker-789/start",
                    "DELETE /containers/worker456",
                    "POST /containers/helper-999/start"
            );
            assertThat(requests).anyMatch(req -> req.startsWith("POST /containers/worker456/rename?name=humite-worker-backup-"));
            assertThat(requests).anyMatch(req -> req.startsWith("POST /containers/create?name=humite-upgrade-helper-"));
            assertThat(requests.indexOf("POST /containers/new-worker-789/start"))
                    .isLessThan(requests.indexOf("DELETE /containers/worker456"));

            JsonNode helperJson = new ObjectMapper().readTree(helperCreateBody.get());
            assertThat(helperJson.path("User").asString("")).isEqualTo("1000:1000");
            assertThat(helperJson.path("HostConfig").path("GroupAdd").get(0).asString("")).isEqualTo("999");
            String cmdScript = helperJson.path("Cmd").get(0).asString("");
            assertThat(cmdScript).contains("set -eu");
            assertThat(cmdScript).contains("restore_old_app");
            assertThat(cmdScript).contains("/rename?name=${APP_BACKUP_NAME}");
            assertThat(cmdScript).contains("exit 1");
        }
    }

    @Test
    void defaultUpgradeExecutorDockerSocketValidatesReleaseTagAndLocalCommandHonorsTimeout(@TempDir Path tempDir)
            throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);

        UpgradeCapability dockerCap = new UpgradeCapability(true, "DOCKER_SOCKET", "DOCKER", null, null, List.of());
        UpgradeJobView unsafeDockerJob = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0;rm -rf /");
        when(detector.detect("v1.2.0;rm -rf /")).thenReturn(dockerCap);
        Path missingSocket = tempDir.resolve("unused.sock");
        var dockerExecutor = new DefaultUpgradeExecutor(
                Runnable::run, props("docker-socket", "", missingSocket.toString()),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "app123"
        );
        dockerExecutor.executeAsync(unsafeDockerJob, dockerCap);
        verify(repo).completeJob(eq(unsafeDockerJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(0),
                anyString(), eq("INVALID_RELEASE_TAG"), anyString(), eq(null));

        Path hangingScript = tempDir.resolve("hang.sh");
        Files.writeString(hangingScript, "#!/bin/sh\necho 'hanging-output'\nsleep 10\n");
        hangingScript.toFile().setExecutable(true);

        UpgradeCapability cmdCap = new UpgradeCapability(true, "LOCAL_COMMAND", "LOCAL", null, null, List.of());
        UpgradeJobView timeoutJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "v1.2.0");
        when(detector.detect("v1.2.0")).thenReturn(cmdCap);
        var timeoutExecutor = new DefaultUpgradeExecutor(
                Runnable::run, props("command", hangingScript.toString(), missingSocket.toString()),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local",
                Duration.ofMillis(1500)
        );
        long startNanos = System.nanoTime();
        timeoutExecutor.executeAsync(timeoutJob, cmdCap);
        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
        assertThat(elapsedMs).isLessThan(5000L);
        verify(repo).completeJob(eq(timeoutJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(75),
                anyString(), eq("UPGRADE_COMMAND_TIMEOUT"), eq("hanging-output"), eq(null));
    }

    @Test
    void defaultUpgradeExecutorAbortsSafelyIfPreflightRecheckBecomesRestricted() {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability cap = new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of());
        UpgradeJobView job = job(UpgradeStrategy.SIMULATED, UpgradeJobStatus.PENDING, "v1.2.0");

        when(detector.detect("v1.2.0")).thenReturn(new UpgradeCapability(
                false, "RESTRICTED", "DOCKER", "UPGRADE_DISABLED", "Disabled", List.of()));

        var executor = new DefaultUpgradeExecutor(
                Runnable::run, props("disabled", "", "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "app"
        );
        executor.executeAsync(job, cap);

        verify(repo).completeJob(eq(job.id()), eq(UpgradeJobStatus.BLOCKED), eq("BLOCKED"), eq(0),
                eq("Disabled"), eq("UPGRADE_DISABLED"), eq("Disabled"), anyList());
        verify(repo, never()).updateJobProgress(any(), any(), anyString(), anyInt(), anyString());
    }

    @Test
    void localCommandShutdownPreservesApplyingForStartupReconciliationAndSimulatedMarksUpToDate(@TempDir Path tempDir)
            throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);

        // Simulated upgrade marks checkState up-to-date on SUCCEEDED
        UpgradeCapability simCap = new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of());
        UpgradeJobView simJob = job(UpgradeStrategy.SIMULATED, UpgradeJobStatus.PENDING, "v1.2.0");
        when(detector.detect("v1.2.0")).thenReturn(simCap);
        var simExec = new DefaultUpgradeExecutor(
                Runnable::run, props("simulated", "", "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "app"
        );
        simExec.executeAsync(simJob, simCap);
        verify(repo).markUpToDateIfMatchesTarget("v1.2.0");

        // InterruptedException during SIMULATED PULLING preserves 45% instead of 0%
        UpgradeJobView interruptedSimJob = job(UpgradeStrategy.SIMULATED, UpgradeJobStatus.PENDING, "v1.2.0");
        var pauseCalls = new AtomicInteger();
        var interruptedSimExec = new DefaultUpgradeExecutor(
                Runnable::run, props("simulated", "", "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(),
                duration -> {
                    if (pauseCalls.incrementAndGet() == 2) {
                        throw new InterruptedException("stop");
                    }
                },
                () -> "app"
        );
        try {
            interruptedSimExec.executeAsync(interruptedSimJob, simCap);
        } finally {
            Thread.interrupted();
        }
        verify(repo).completeJob(eq(interruptedSimJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(45),
                anyString(), eq("UPGRADE_INTERRUPTED"), anyString(), eq(null));

        // Real ThreadPoolTaskExecutor shutdown during LOCAL_COMMAND APPLYING preserves APPLYING (does NOT failJob)
        Path startedMarker = tempDir.resolve("started.txt");
        Path slowScript = tempDir.resolve("self-restart.sh");
        Files.writeString(slowScript, "#!/bin/sh\necho started > \"" + startedMarker + "\"\nsleep 2\n");
        slowScript.toFile().setExecutable(true);

        var config = new UpdateAsyncConfig();
        ThreadPoolTaskExecutor taskExecutor = (ThreadPoolTaskExecutor) config.systemUpgradeExecutor();
        CountDownLatch applyingLatch = new CountDownLatch(1);
        var cmdRepo = mock(SystemUpdateRepository.class);
        when(cmdRepo.updateJobProgress(any(), eq(UpgradeJobStatus.APPLYING), eq("APPLYING"), eq(75), anyString()))
                .thenAnswer(inv -> {
                    applyingLatch.countDown();
                    return true;
                });
        UpgradeCapability cmdCap = new UpgradeCapability(true, "LOCAL_COMMAND", "LOCAL", null, null, List.of());
        when(detector.detect("V1.2.0")).thenReturn(cmdCap);
        UpgradeJobView cmdJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "V1.2.0");

        var cmdExecutor = new DefaultUpgradeExecutor(
                taskExecutor, props("command", slowScript.toString(), "/var/run/docker.sock"),
                cmdRepo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        cmdExecutor.executeAsync(cmdJob, cmdCap);
        assertThat(applyingLatch.await(3, TimeUnit.SECONDS)).isTrue();
        long deadline = System.currentTimeMillis() + 3000L;
        while (!Files.exists(startedMarker) && System.currentTimeMillis() < deadline) {
            Thread.sleep(20L);
        }
        assertThat(Files.exists(startedMarker)).isTrue();

        taskExecutor.shutdown();
        assertThat(taskExecutor.getThreadPoolExecutor().awaitTermination(3, TimeUnit.SECONDS)).isTrue();
        verify(cmdRepo, never()).completeJob(eq(cmdJob.id()), eq(UpgradeJobStatus.FAILED), anyString(), anyInt(),
                anyString(), any(), any(), any());
    }

    @Test
    void localCommandHandlesUppercaseVTagNonExecutableAtRuntimeAndTruncatesLongOutput(@TempDir Path tempDir)
            throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability cmdCap = new UpgradeCapability(true, "LOCAL_COMMAND", "LOCAL", null, null, List.of());
        when(detector.detect("V1.2.0")).thenReturn(cmdCap);

        // Non-executable command at runtime
        Path missingCmd = tempDir.resolve("missing.sh");
        var missingExec = new DefaultUpgradeExecutor(
                Runnable::run, props("command", missingCmd.toString(), "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        UpgradeJobView missingJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "V1.2.0");
        missingExec.executeAsync(missingJob, cmdCap);
        verify(repo).completeJob(eq(missingJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(0),
                anyString(), eq("UPGRADE_COMMAND_NOT_EXECUTABLE"), anyString(), eq(null));

        // Uppercase V tag succeeds and marks up-to-date
        Path okScript = tempDir.resolve("ok-v.sh");
        Files.writeString(okScript, "#!/bin/sh\nexit 0\n");
        okScript.toFile().setExecutable(true);
        var okExec = new DefaultUpgradeExecutor(
                Runnable::run, props("command", okScript.toString(), "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        UpgradeJobView okJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "V1.2.0");
        okExec.executeAsync(okJob, cmdCap);
        verify(repo).completeJob(eq(okJob.id()), eq(UpgradeJobStatus.SUCCEEDED), eq("SUCCEEDED"), eq(100),
                anyString(), eq(null), eq(null), eq(null));
        verify(repo).markUpToDateIfMatchesTarget("V1.2.0");

        // Output truncation at 4096 bytes
        Path noisyScript = tempDir.resolve("noisy.sh");
        Files.writeString(noisyScript, "#!/bin/sh\nyes A | head -n 5000 | tr -d '\\n'\nexit 3\n");
        noisyScript.toFile().setExecutable(true);
        var noisyExec = new DefaultUpgradeExecutor(
                Runnable::run, props("command", noisyScript.toString(), "/var/run/docker.sock"),
                repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                new UnixSocketDockerClient(), duration -> {}, () -> "local"
        );
        UpgradeJobView noisyJob = job(UpgradeStrategy.LOCAL_COMMAND, UpgradeJobStatus.PENDING, "V1.2.0");
        noisyExec.executeAsync(noisyJob, cmdCap);
        verify(repo).completeJob(eq(noisyJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(75),
                anyString(), eq("UPGRADE_COMMAND_FAILED"),
                org.mockito.ArgumentMatchers.argThat(detail -> detail != null && detail.length() <= 1000 && detail.startsWith("Exit code 3: ")),
                eq(null));
    }

    @Test
    void dockerSocketCoversRollbackOnWorkerCreateOrEmptyIdHostMountBindFallbackAndErrorBranches(@TempDir Path tempDir)
            throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability dockerCap = new UpgradeCapability(true, "DOCKER_SOCKET", "DOCKER", null, null, List.of());
        when(detector.detect("V1.2.0")).thenReturn(dockerCap);
        when(detector.detect("v1.2.0")).thenReturn(dockerCap);

        // 1. Worker /containers/create returning empty Id rolls back old worker and fails without deleting old worker
        Path sock1 = tempDir.resolve("docker-rollback.sock");
        List<String> reqs1 = new ArrayList<>();
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(sock1));
            Thread daemon = startCustomMockDaemon(server, reqs1, methodTarget -> {
                if (methodTarget.equals("GET /_ping")) return http200("OK");
                if (methodTarget.equals("GET /containers/app123/json")) {
                    return http200("""
                            {"Id":"app123","Name":"/humite-app","Config":{"Env":[],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{}}}
                            """);
                }
                if (methodTarget.startsWith("POST /images/create")) return http200("{\"status\":\"ok\"}\n");
                if (methodTarget.equals("GET /containers/json?all=true")) {
                    return http200("""
                            [{"Id":"w1","Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"worker"}},
                             {"Id":"other-w","Labels":{"com.docker.compose.project":"other-stack","com.docker.compose.service":"worker"}}]
                            """);
                }
                if (methodTarget.equals("GET /containers/w1/json")) {
                    return http200("""
                            {"Id":"w1","Name":"/humite-worker","Config":{"Env":[],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"worker"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{}}}
                            """);
                }
                if (methodTarget.startsWith("POST /containers/create")) return http200("{\"Id\":\"\"}");
                return "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n";
            });
            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", sock1.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> "app123"
            );
            UpgradeJobView job1 = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "V1.2.0");
            exec.executeAsync(job1, dockerCap);
            daemon.join(3000L);
            verify(repo).completeJob(eq(job1.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(75),
                    anyString(), eq("DOCKER_WORKER_REPLACE_FAILED"), anyString(), eq(null));
            assertThat(reqs1).doesNotContain("DELETE /containers/w1");
            assertThat(reqs1).doesNotContain("GET /containers/other-w/json");
            assertThat(reqs1).contains("POST /containers/w1/rename?name=humite-worker", "POST /containers/w1/start");
        }

        // 2. HOSTNAME null -> fallback to /containers/json + host Mounts bind resolution for helper
        Path sock2 = tempDir.resolve("docker-mounts.sock");
        List<String> reqs2 = new ArrayList<>();
        AtomicReference<String> helperBody = new AtomicReference<>();
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(sock2));
            Thread daemon = startCustomMockDaemon(server, reqs2, (methodTarget, body) -> {
                if (methodTarget.equals("GET /_ping")) return http200("OK");
                if (methodTarget.equals("GET /containers/json?all=true")) {
                    return http200("""
                            [{"Id":"app123","State":"running","Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}}]
                            """);
                }
                if (methodTarget.equals("GET /containers/app123/json")) {
                    return http200("""
                            {"Id":"app123","Name":"/humite-app","Mounts":[{"Source":"/host/custom/docker.sock","Destination":"%s"}],"Config":{"Env":[],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{}}}
                            """.formatted(sock2.toString().replace("\\", "\\\\")));
                }
                if (methodTarget.startsWith("POST /images/create")) return http200("{\"status\":\"ok\"}\n");
                if (methodTarget.startsWith("POST /containers/create")) {
                    helperBody.set(body);
                    return http200("{\"Id\":\"helper-1\"}");
                }
                return "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n";
            });
            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", sock2.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> null
            );
            UpgradeJobView job2 = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(job2, dockerCap);
            daemon.join(3000L);
            verify(repo).updateJobProgress(eq(job2.id()), eq(UpgradeJobStatus.RESTARTING), eq("RESTARTING"), eq(95), anyString());
            JsonNode helperJson = new ObjectMapper().readTree(helperBody.get());
            assertThat(helperJson.path("HostConfig").path("Binds").get(0).asString(""))
                    .isEqualTo("/host/custom/docker.sock:/var/run/docker.sock");
        }

        // 3. Ambiguous multi-project fallback -> DOCKER_SELF_CONTAINER_AMBIGUOUS
        Path sock3 = tempDir.resolve("docker-ambiguous.sock");
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(sock3));
            Thread daemon = startCustomMockDaemon(server, new ArrayList<>(), methodTarget -> {
                if (methodTarget.equals("GET /_ping")) return http200("OK");
                if (methodTarget.equals("GET /containers/json?all=true")) {
                    return http200("""
                            [{"Id":"a1","Labels":{"com.docker.compose.project":"stack1","com.docker.compose.service":"app"}},
                             {"Id":"a2","Labels":{"com.docker.compose.project":"stack2","com.docker.compose.service":"app"}}]
                            """);
                }
                return "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n";
            });
            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", sock3.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> null
            );
            UpgradeJobView job3 = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(job3, dockerCap);
            daemon.join(3000L);
            verify(repo).completeJob(eq(job3.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(15),
                    anyString(), eq("DOCKER_SELF_CONTAINER_AMBIGUOUS"), anyString(), eq(null));
        }

        // 4. ping != 200 -> DOCKER_ENGINE_UNREACHABLE; NDJSON errorDetail -> DOCKER_IMAGE_PULL_FAILED; helper start failure -> DOCKER_HELPER_SPAWN_FAILED
        Path sock4 = tempDir.resolve("docker-errors.sock");
        AtomicBoolean pingOk = new AtomicBoolean(false);
        AtomicBoolean pullOk = new AtomicBoolean(false);
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(sock4));
            Thread daemon = startCustomMockDaemon(server, new ArrayList<>(), methodTarget -> {
                if (methodTarget.equals("GET /_ping")) {
                    return pingOk.get() ? http200("OK") : "HTTP/1.1 500 Error\r\nContent-Length: 0\r\n\r\n";
                }
                if (methodTarget.equals("GET /containers/app123/json")) {
                    return http200("{\"Id\":\"app123\",\"Name\":\"/humite-app\",\"Config\":{\"Env\":[],\"Labels\":{}},\"HostConfig\":{},\"NetworkSettings\":{\"Networks\":{}}}");
                }
                if (methodTarget.startsWith("POST /images/create")) {
                    return pullOk.get()
                            ? http200("{\"status\":\"ok\"}\n")
                            : http200("{\"errorDetail\":{\"message\":\"manifest unknown\"}}\n");
                }
                if (methodTarget.equals("GET /containers/json?all=true")) return http200("[]");
                if (methodTarget.startsWith("POST /containers/create")) return http200("{\"Id\":\"helper-bad\"}");
                if (methodTarget.endsWith("/start")) return "HTTP/1.1 500 Error\r\nContent-Length: 0\r\n\r\n";
                return "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n";
            });
            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", sock4.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> "app123"
            );

            UpgradeJobView pingFailJob = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(pingFailJob, dockerCap);
            verify(repo).completeJob(eq(pingFailJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(15),
                    anyString(), eq("DOCKER_ENGINE_UNREACHABLE"), anyString(), eq(null));

            pingOk.set(true);
            UpgradeJobView pullFailJob = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(pullFailJob, dockerCap);
            verify(repo).completeJob(eq(pullFailJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(45),
                    anyString(), eq("DOCKER_IMAGE_PULL_FAILED"), eq("manifest unknown"), eq(null));

            pullOk.set(true);
            UpgradeJobView helperFailJob = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(helperFailJob, dockerCap);
            verify(repo).completeJob(eq(helperFailJob.id()), eq(UpgradeJobStatus.FAILED), eq("FAILED"), eq(95),
                    anyString(), eq("DOCKER_HELPER_SPAWN_FAILED"), anyString(), eq(null));
            daemon.interrupt();
            daemon.join(1000L);
        }
    }

    @Test
    void dockerSocketFallsBackToCompatibleBareTagTracksStreamingProgressAndRetriesTransientPullFailure(
            @TempDir Path tempDir) throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability dockerCap = new UpgradeCapability(true, "DOCKER_SOCKET", "DOCKER", null, null, List.of());
        when(detector.detect("v1.2.0")).thenReturn(dockerCap);

        Path sock = tempDir.resolve("docker-compat.sock");
        AtomicInteger barePullCalls = new AtomicInteger(0);
        AtomicReference<String> helperCreateBody = new AtomicReference<>();
        List<String> requests = new ArrayList<>();
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.UNIX)) {
            server.bind(UnixDomainSocketAddress.of(sock));
            Thread daemon = startCustomMockDaemon(server, requests, (methodTarget, body) -> {
                if (methodTarget.equals("GET /_ping")) {
                    return http200("OK");
                }
                if (methodTarget.equals("GET /containers/app123/json")) {
                    return http200("""
                            {"Id":"app123","Name":"/humite-app","Config":{"User":"1000:1000","Env":["A=1"],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{}}}
                            """);
                }
                if (methodTarget.equals("POST /images/create?fromImage=ghcr.io%2Fjohntao2004%2Fhumite&tag=v1.2.0")) {
                    return "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: 30\r\n\r\n"
                            + "{\"message\":\"manifest unknown\"}";
                }
                if (methodTarget.equals("POST /images/create?fromImage=ghcr.io%2Fjohntao2004%2Fhumite&tag=1.2.0")) {
                    if (barePullCalls.incrementAndGet() == 1) {
                        return "HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n";
                    }
                    String ndjson = "{\"id\":\"layer1\",\"progressDetail\":{\"current\":25,\"total\":100}}\n"
                            + "{\"id\":\"layer1\",\"progressDetail\":{\"current\":100,\"total\":100}}\n";
                    return http200(ndjson);
                }
                if (methodTarget.equals("GET /containers/json?all=true")) {
                    return http200("[]");
                }
                if (methodTarget.startsWith("POST /containers/create")) {
                    helperCreateBody.set(body);
                    return http200("{\"Id\":\"helper-1\"}");
                }
                return "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n";
            });

            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", sock.toString()),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> "app123"
            );
            UpgradeJobView job = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(job, dockerCap);
            server.close();
            daemon.interrupt();
            daemon.join(1000L);

            assertThat(barePullCalls.get()).isEqualTo(2);
            verify(repo).updateJobProgress(eq(job.id()), eq(UpgradeJobStatus.PULLING), eq("PULLING"), eq(50), anyString());
            verify(repo).updateJobProgress(eq(job.id()), eq(UpgradeJobStatus.PULLING), eq("PULLING"), eq(68), anyString());
            verify(repo).updateJobProgress(eq(job.id()), eq(UpgradeJobStatus.APPLYING), eq("APPLYING"), eq(75), anyString());
            verify(repo).updateJobProgress(eq(job.id()), eq(UpgradeJobStatus.RESTARTING), eq("RESTARTING"), eq(95), anyString());
            JsonNode helperJson = new ObjectMapper().readTree(helperCreateBody.get());
            assertThat(helperJson.path("Image").asString("")).isEqualTo("ghcr.io/johntao2004/humite:1.2.0");
        }
    }

    @Test
    void dockerSocketSupportsRemoteHttpSocketProxyWithoutBindingHostSocket() throws Exception {
        var repo = mock(SystemUpdateRepository.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var audit = mock(AuditService.class);
        UpgradeCapability dockerCap = new UpgradeCapability(true, "DOCKER_SOCKET", "DOCKER", null, null, List.of());
        when(detector.detect("v1.2.0")).thenReturn(dockerCap);

        AtomicReference<String> helperCreateBody = new AtomicReference<>();
        List<String> requests = new ArrayList<>();
        try (ServerSocketChannel server = ServerSocketChannel.open(StandardProtocolFamily.INET)) {
            server.bind(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0));
            int port = ((InetSocketAddress) server.getLocalAddress()).getPort();
            String endpoint = "http://127.0.0.1:" + port;

            Thread daemon = startCustomMockDaemon(server, requests, (methodTarget, body) -> {
                if (methodTarget.equals("GET /_ping")) {
                    return http200("OK");
                }
                if (methodTarget.equals("GET /containers/app123/json")) {
                    return http200("""
                            {"Id":"app123","Name":"/humite-app","Mounts":[{"Source":"/var/run/docker.sock","Destination":"/var/run/docker.sock"}],"Config":{"User":"1000:1000","Env":["HUMITE_UPDATES_CURRENT_VERSION=1.1.0","HUMITE_UPDATES_DOCKER_SOCKET_PATH=http://docker-proxy:2375"],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{"humite_default":{"Aliases":["app"]},"humite_docker-proxy":{"Aliases":["app"]}}}}
                            """);
                }
                if (methodTarget.startsWith("POST /images/create")) {
                    return http200("{\"status\":\"ok\"}\n");
                }
                if (methodTarget.equals("GET /containers/json?all=true")) {
                    return http200("[]");
                }
                if (methodTarget.startsWith("POST /containers/create")) {
                    helperCreateBody.set(body);
                    return http200("{\"Id\":\"helper-proxy\"}");
                }
                return "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n";
            });

            var exec = new DefaultUpgradeExecutor(
                    Runnable::run, props("docker-socket", "", endpoint),
                    repo, detector, audit, HumiteMessages.defaultInstance(), new ObjectMapper(),
                    new UnixSocketDockerClient(), duration -> {}, () -> "app123"
            );
            UpgradeJobView job = job(UpgradeStrategy.DOCKER_SOCKET, UpgradeJobStatus.PENDING, "v1.2.0");
            exec.executeAsync(job, dockerCap);
            server.close();
            daemon.interrupt();
            daemon.join(1000L);

            verify(repo).updateJobProgress(eq(job.id()), eq(UpgradeJobStatus.RESTARTING), eq("RESTARTING"), eq(95), anyString());
            verify(repo, never()).completeJob(any(), eq(UpgradeJobStatus.FAILED), anyString(), anyInt(), anyString(), any(), any(), any());
            JsonNode helperJson = new ObjectMapper().readTree(helperCreateBody.get());
            assertThat(helperJson.path("HostConfig").has("Binds")).isFalse();
            assertThat(helperJson.path("HostConfig").has("GroupAdd")).isFalse();
            assertThat(helperJson.path("NetworkingConfig").path("EndpointsConfig").has("humite_docker-proxy")).isTrue();
            assertThat(helperJson.path("Env").toString()).contains("DOCKER_API_URL=" + endpoint);
            assertThat(helperJson.path("Env").toString()).doesNotContain("HUMITE_UPDATES_CURRENT_VERSION=");
            assertThat(helperJson.path("Cmd").get(0).asString("")).contains("DOCKER_API_URL");
        }
    }

    @FunctionalInterface
    private interface MockDockerHandler {
        String handle(String methodTarget, String body);
    }

    private static Thread startCustomMockDaemon(
            ServerSocketChannel server,
            List<String> requests,
            java.util.function.Function<String, String> handler) {
        return startCustomMockDaemon(server, requests, (methodTarget, body) -> handler.apply(methodTarget));
    }

    private static Thread startCustomMockDaemon(
            ServerSocketChannel server,
            List<String> requests,
            MockDockerHandler handler) {
        Thread thread = new Thread(() -> {
            while (!Thread.currentThread().isInterrupted() && server.isOpen()) {
                try (SocketChannel client = server.accept()) {
                    String req = readHttpRequest(client);
                    if (req.isBlank()) {
                        continue;
                    }
                    String[] headerAndBody = req.split("\r\n\r\n", 2);
                    String firstLine = headerAndBody[0].split("\r\n", 2)[0];
                    String[] parts = firstLine.split(" ");
                    String methodTarget = parts[0] + " " + parts[1];
                    requests.add(methodTarget);
                    String response = handler.handle(methodTarget, headerAndBody.length > 1 ? headerAndBody[1] : "");
                    writeString(client, response);
                } catch (IOException ex) {
                    break;
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static Thread startMockDockerDaemon(
            ServerSocketChannel server,
            List<String> requests,
            AtomicReference<String> helperCreateBody) {
        Thread thread = new Thread(() -> {
            int createdCount = 0;
            for (int i = 0; i < 12; i++) {
                try (SocketChannel client = server.accept()) {
                    String req = readHttpRequest(client);
                    String[] headerAndBody = req.split("\r\n\r\n", 2);
                    String firstLine = headerAndBody[0].split("\r\n", 2)[0];
                    String[] parts = firstLine.split(" ");
                    String methodTarget = parts[0] + " " + parts[1];
                    requests.add(methodTarget);

                    if (methodTarget.equals("GET /_ping")) {
                        writeString(client, http200("OK"));
                    } else if (methodTarget.equals("GET /containers/app123/json")) {
                        writeString(client, http200("""
                                {"Id":"app123","Name":"/humite-app","Config":{"User":"1000:1000","Env":["A=1"],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},"HostConfig":{"Binds":[],"GroupAdd":["999"]},"NetworkSettings":{"Networks":{"humite_default":{"Aliases":["app"]}}}}
                                """));
                    } else if (methodTarget.startsWith("POST /images/create")) {
                        String chunk1 = "{\"status\":\"Pulling from ghcr.io/johntao2004/humite\"}\n";
                        String chunk2 = "{\"status\":\"Downloaded newer image\"}\n";
                        writeString(client, "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n"
                                + Integer.toHexString(chunk1.length()) + "\r\n" + chunk1 + "\r\n");
                        Thread.sleep(20L);
                        writeString(client, Integer.toHexString(chunk2.length()) + "\r\n" + chunk2 + "\r\n"
                                + "0\r\n\r\n");
                    } else if (methodTarget.equals("GET /containers/json?all=true")) {
                        writeString(client, http200("""
                                [{"Id":"app123","Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"app"}},
                                 {"Id":"worker456","Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"worker"}}]
                                """));
                    } else if (methodTarget.equals("GET /containers/worker456/json")) {
                        writeString(client, http200("""
                                {"Id":"worker456","Name":"/humite-worker","Config":{"Env":["SPRING_PROFILES_ACTIVE=worker"],"Labels":{"com.docker.compose.project":"humite","com.docker.compose.service":"worker"}},"HostConfig":{"Binds":[]},"NetworkSettings":{"Networks":{"humite_default":{"Aliases":["worker"]}}}}
                                """));
                    } else if (methodTarget.endsWith("/stop?t=15") || methodTarget.contains("/rename?") || methodTarget.startsWith("DELETE ")) {
                        writeString(client, "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n");
                    } else if (methodTarget.startsWith("POST /containers/create")) {
                        createdCount++;
                        if (createdCount == 2 && headerAndBody.length > 1) {
                            helperCreateBody.set(headerAndBody[1]);
                        }
                        String newId = createdCount == 1 ? "new-worker-789" : "helper-999";
                        writeString(client, http200("{\"Id\":\"" + newId + "\"}"));
                    } else if (methodTarget.endsWith("/start")) {
                        writeString(client, "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\n\r\n");
                    } else {
                        writeString(client, "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    }
                } catch (IOException | InterruptedException ex) {
                    break;
                }
            }
        });
        thread.setDaemon(true);
        thread.start();
        return thread;
    }

    private static void writeString(SocketChannel client, String text) throws IOException {
        ByteBuffer buf = ByteBuffer.wrap(text.getBytes(StandardCharsets.UTF_8));
        while (buf.hasRemaining()) {
            client.write(buf);
        }
    }

    private static String http200(String body) {
        return "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: "
                + body.getBytes(StandardCharsets.UTF_8).length + "\r\n\r\n" + body;
    }

    private static String readHttpRequest(SocketChannel client) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ByteBuffer buf = ByteBuffer.allocate(4096);
        int contentLength = -1;
        int headerEnd = -1;
        while (true) {
            buf.clear();
            int n = client.read(buf);
            if (n <= 0) {
                break;
            }
            out.write(buf.array(), 0, n);
            byte[] current = out.toByteArray();
            if (headerEnd < 0) {
                String text = new String(current, StandardCharsets.ISO_8859_1);
                int idx = text.indexOf("\r\n\r\n");
                if (idx >= 0) {
                    headerEnd = idx + 4;
                    for (String line : text.substring(0, idx).split("\r\n")) {
                        if (line.toLowerCase().startsWith("content-length:")) {
                            contentLength = Integer.parseInt(line.substring(15).strip());
                        }
                    }
                    if (contentLength <= 0 || current.length >= headerEnd + contentLength) {
                        break;
                    }
                }
            } else if (current.length >= headerEnd + contentLength) {
                break;
            }
        }
        return out.toString(StandardCharsets.UTF_8);
    }

    private static HumiteProperties props(String upgradeMode, String upgradeCommand, String socketPath) {
        var updates = new HumiteProperties.Updates(
                null, null, null, null, "1.0.0", "ghcr.io/johntao2004/humite:latest",
                Duration.ofSeconds(5), Duration.ofMinutes(15), upgradeMode, upgradeCommand, socketPath, "docker"
        );
        return new HumiteProperties(
                null, null, null, null, null, null, null, null, null, null, null, updates
        );
    }

    private static SystemUpdateStateRecord stateWithRelease(String tag, boolean prerelease) {
        String ver = SemVer.tryParse(tag).map(SemVer::normalized).orElse(tag);
        return new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, OffsetDateTime.now(FIXED_CLOCK), null,
                CheckStatus.UPDATE_AVAILABLE, null, null, null, "\"e1\"",
                tag, ver, tag, "notes", "https://example.com", prerelease, null, null, null, OffsetDateTime.now(FIXED_CLOCK));
    }

    private static UpgradeJobView job(UpgradeStrategy strategy, UpgradeJobStatus status, String tag) {
        return new UpgradeJobView(
                UUID.randomUUID(), tag, SemVer.tryParse(tag).map(SemVer::normalized).orElse(tag),
                "1.0.0", UpdateChannel.STABLE, strategy, status, status.name(), 0,
                "msg", null, null, List.of(), ADMIN.id(),
                OffsetDateTime.now(FIXED_CLOCK), null, OffsetDateTime.now(FIXED_CLOCK));
    }
}
