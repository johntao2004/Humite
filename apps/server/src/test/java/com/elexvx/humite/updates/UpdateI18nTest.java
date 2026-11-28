package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStatusView;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import tools.jackson.databind.ObjectMapper;

class UpdateI18nTest {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-11-24T06:00:00Z"), ZoneOffset.UTC);

    @AfterEach
    void resetLocale() {
        HumiteLocaleFilter.restoreLocale(null);
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void systemUpgradeExecutorPropagatesEnLocale() throws Exception {
        var config = new UpdateAsyncConfig();
        ThreadPoolTaskExecutor executor = (ThreadPoolTaskExecutor) config.systemUpgradeExecutor();
        try {
            HumiteLocaleFilter.bindLocale(Locale.ENGLISH);
            LocaleContextHolder.setLocale(Locale.ENGLISH);

            AtomicReference<Locale> workerActiveLocale = new AtomicReference<>();
            AtomicReference<Locale> workerSpringLocale = new AtomicReference<>();
            AtomicReference<String> workerMessage = new AtomicReference<>();
            CompletableFuture<Void> done = new CompletableFuture<>();

            executor.execute(() -> {
                try {
                    workerActiveLocale.set(HumiteLocaleFilter.activeLocale());
                    workerSpringLocale.set(LocaleContextHolder.getLocale());
                    workerMessage.set(HumiteMessages.defaultInstance().get("updates.upgrade.stage.pulling", "v2.0.0"));
                    done.complete(null);
                } catch (Throwable ex) {
                    done.completeExceptionally(ex);
                }
            });

            HumiteLocaleFilter.restoreLocale(null);
            LocaleContextHolder.resetLocaleContext();

            done.get(5, TimeUnit.SECONDS);
            assertThat(workerActiveLocale.get()).isEqualTo(Locale.ENGLISH);
            assertThat(workerSpringLocale.get()).isEqualTo(Locale.ENGLISH);
            assertThat(workerMessage.get()).isEqualTo("Fetching release v2.0.0.");
        } finally {
            executor.shutdown();
        }
    }

    @Test
    void upgradeJobViewReprojectsOnLocaleSwitchWithoutSchemaChange() {
        var repo = mock(SystemUpdateRepository.class);
        var versionProvider = mock(AppVersionProvider.class);
        var releaseClient = mock(GitHubReleaseClient.class);
        var detector = mock(UpdateEnvironmentDetector.class);
        var upgradeExecutor = mock(UpgradeExecutor.class);
        var audit = mock(AuditService.class);
        HumiteMessages messages = HumiteMessages.defaultInstance();

        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(detector.detect(any())).thenReturn(new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        when(repo.ensureAndGetState()).thenReturn(new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, OffsetDateTime.now(FIXED_CLOCK), null,
                CheckStatus.UPDATE_AVAILABLE, null, null, null, "\"e1\"",
                "v2.0.0", "2.0.0", "v2.0.0", "notes", "https://example.com", false, null, null, null, null));

        // 1. Blocked Docker job persisted in zh-CN
        UpgradeJobView zhBlockedJob = new UpgradeJobView(
                UUID.randomUUID(),
                "v2.0.0",
                "2.0.0",
                "1.0.0",
                UpdateChannel.STABLE,
                UpgradeStrategy.RESTRICTED,
                UpgradeJobStatus.BLOCKED,
                "BLOCKED",
                0,
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.capability.docker_socket_missing"),
                "DOCKER_SOCKET_MISSING",
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.capability.docker_socket_missing"),
                List.of(
                        new ManualUpgradeStep(
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.pull.title"),
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.pull.description", "ghcr.io/johntao2004/humite:v2.0.0"),
                                "HUMITE_IMAGE=ghcr.io/johntao2004/humite:v2.0.0 docker compose pull app worker"),
                        new ManualUpgradeStep(
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.recreate.title"),
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.recreate.description"),
                                "HUMITE_IMAGE=ghcr.io/johntao2004/humite:v2.0.0 docker compose up -d app worker"),
                        new ManualUpgradeStep(
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.verify.title"),
                                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.manual.docker.verify.description"),
                                "docker compose ps && docker compose logs -f app")
                ),
                null,
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK)
        );
        when(repo.findActiveJob()).thenReturn(Optional.empty());
        when(repo.findLatestJob()).thenReturn(Optional.of(zhBlockedJob));

        var service = new SystemUpdateService(
                repo, versionProvider, releaseClient, detector, upgradeExecutor, audit,
                messages, new ObjectMapper(), FIXED_CLOCK);

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        UpgradeJobView enBlocked = service.currentUpgrade().orElseThrow();
        assertThat(enBlocked.message()).isEqualTo(messages.get(Locale.ENGLISH, "updates.capability.docker_socket_missing"));
        assertThat(enBlocked.errorDetail()).isEqualTo(messages.get(Locale.ENGLISH, "updates.capability.docker_socket_missing"));
        assertThat(enBlocked.manualSteps()).hasSize(3);
        assertThat(enBlocked.manualSteps().get(0).title())
                .isEqualTo(messages.get(Locale.ENGLISH, "updates.manual.docker.pull.title"));
        assertThat(enBlocked.manualSteps().get(0).description())
                .isEqualTo(messages.get(Locale.ENGLISH, "updates.manual.docker.pull.description", "ghcr.io/johntao2004/humite:v2.0.0"));
        assertThat(enBlocked.manualSteps().get(1).title())
                .isEqualTo(messages.get(Locale.ENGLISH, "updates.manual.docker.recreate.title"));

        SystemUpdateStatusView enStatus = service.status();
        assertThat(enStatus.latestUpgrade().message()).doesNotContainPattern("[\\u4e00-\\u9fff]");

        // 2. Reconciled FAILED job persisted in zh-CN -> reprojected in en and zh-CN
        UpgradeJobView zhFailedJob = new UpgradeJobView(
                UUID.randomUUID(),
                "v2.0.0",
                "2.0.0",
                "1.0.0",
                UpdateChannel.STABLE,
                UpgradeStrategy.DOCKER_SOCKET,
                UpgradeJobStatus.FAILED,
                "FAILED",
                95,
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.upgrade.stage.failed"),
                "UPGRADE_RESTART_INCOMPLETE",
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.upgrade.error.restart_incomplete", "1.0.0", "2.0.0"),
                List.of(),
                null,
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK)
        );
        when(repo.findLatestJob()).thenReturn(Optional.of(zhFailedJob));

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        UpgradeJobView enFailed = service.currentUpgrade().orElseThrow();
        assertThat(enFailed.message()).isEqualTo(messages.get(Locale.ENGLISH, "updates.upgrade.stage.failed"));
        assertThat(enFailed.errorDetail())
                .isEqualTo("Application restarted on version 1.0.0 before reaching target version 2.0.0.");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        UpgradeJobView zhFailed = service.currentUpgrade().orElseThrow();
        assertThat(zhFailed.message()).isEqualTo(messages.get(Locale.SIMPLIFIED_CHINESE, "updates.upgrade.stage.failed"));
        assertThat(zhFailed.errorDetail())
                .isEqualTo("服务已在版本 1.0.0 重启，尚未达到目标版本 2.0.0。");

        // 3. Blank-output command failure persisted in zh-CN -> reprojected in en and zh-CN
        UpgradeJobView zhCmdFailed = new UpgradeJobView(
                UUID.randomUUID(),
                "v2.0.0",
                "2.0.0",
                "1.0.0",
                UpdateChannel.STABLE,
                UpgradeStrategy.LOCAL_COMMAND,
                UpgradeJobStatus.FAILED,
                "FAILED",
                75,
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.upgrade.stage.failed"),
                "UPGRADE_COMMAND_FAILED",
                messages.get(Locale.SIMPLIFIED_CHINESE, "updates.upgrade.error.command_failed_code", 7),
                List.of(),
                null,
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK),
                OffsetDateTime.now(FIXED_CLOCK)
        );
        when(repo.findLatestJob()).thenReturn(Optional.of(zhCmdFailed));

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        UpgradeJobView enCmdFailed = service.currentUpgrade().orElseThrow();
        assertThat(enCmdFailed.errorDetail()).isEqualTo("Upgrade command exited with code 7.");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        UpgradeJobView zhCmdFailedOut = service.currentUpgrade().orElseThrow();
        assertThat(zhCmdFailedOut.errorDetail()).isEqualTo("升级命令执行失败（退出码 7）。");
    }
}
