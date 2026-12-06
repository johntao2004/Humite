package com.elexvx.humite.updates;

import static org.hamcrest.Matchers.nullValue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.I18nConfig;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchOutcome;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchStatus;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.security.Principal;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import tools.jackson.databind.ObjectMapper;

@SpringJUnitWebConfig(SystemUpdateControllerWebTest.Config.class)
@ActiveProfiles("api")
class SystemUpdateControllerWebTest {
    private static final Instant NOW_INSTANT = Instant.parse("2026-11-23T20:00:00Z");
    private static final OffsetDateTime NOW = OffsetDateTime.ofInstant(NOW_INSTANT, ZoneOffset.UTC);
    private static final UUID ADMIN_ID = UUID.fromString("00000000-0000-0000-0000-000000000010");
    private static final HumiteUser ADMIN = new HumiteUser(
            ADMIN_ID, "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, NOW, null, "en");

    @Configuration
    @EnableWebMvc
    @Import({I18nConfig.class, SystemUpdateController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class})
    static class Config {
        @Bean
        SystemUpdateRepository repository() {
            return mock(SystemUpdateRepository.class);
        }

        @Bean
        AppVersionProvider versionProvider() {
            return mock(AppVersionProvider.class);
        }

        @Bean
        GitHubReleaseClient releaseClient() {
            return mock(GitHubReleaseClient.class);
        }

        @Bean
        UpdateEnvironmentDetector environmentDetector() {
            return mock(UpdateEnvironmentDetector.class);
        }

        @Bean
        UpgradeExecutor upgradeExecutor() {
            return mock(UpgradeExecutor.class);
        }

        @Bean
        AuditService auditService() {
            return mock(AuditService.class);
        }

        @Bean
        RolePermissionService rolePermissionService() {
            return mock(RolePermissionService.class);
        }

        @Bean
        UserRepository userRepository() {
            return mock(UserRepository.class);
        }

        @Bean
        SiteSettingsService siteSettingsService() {
            var service = mock(SiteSettingsService.class);
            when(service.current()).thenReturn(new SiteSettingsService.Settings(
                    "Humite", "", "", "", "", false, true, "", "", "", "", "zh-CN"));
            return service;
        }

        @Bean
        SystemUpdateService systemUpdateService(
                SystemUpdateRepository repository,
                AppVersionProvider versionProvider,
                GitHubReleaseClient releaseClient,
                UpdateEnvironmentDetector environmentDetector,
                UpgradeExecutor upgradeExecutor,
                AuditService auditService,
                HumiteMessages messages) {
            return new SystemUpdateService(
                    repository,
                    versionProvider,
                    releaseClient,
                    environmentDetector,
                    upgradeExecutor,
                    auditService,
                    messages,
                    new ObjectMapper(),
                    Clock.fixed(NOW_INSTANT, ZoneOffset.UTC)
            );
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    HumiteLocaleFilter localeFilter;
    @Autowired
    SystemUpdateRepository repository;
    @Autowired
    AppVersionProvider versionProvider;
    @Autowired
    GitHubReleaseClient releaseClient;
    @Autowired
    UpdateEnvironmentDetector environmentDetector;
    @Autowired
    UpgradeExecutor upgradeExecutor;
    @Autowired
    RolePermissionService permissions;

    MockMvc mvc;
    final Principal adminPrincipal = () -> "admin";

    @BeforeEach
    void setup() {
        reset(repository, versionProvider, releaseClient, environmentDetector, upgradeExecutor, permissions);
        when(permissions.actor(any())).thenReturn(ADMIN);
        when(versionProvider.currentVersion()).thenReturn("1.0.0");
        when(repository.ensureAndGetState()).thenReturn(availableState());
        when(repository.findActiveJob()).thenReturn(Optional.empty());
        when(repository.findLatestJob()).thenReturn(Optional.empty());
        when(environmentDetector.detect(anyString())).thenReturn(
                new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()));
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .addFilters(localeFilter)
                .build();
    }

    @AfterEach
    void cleanup() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void statusSerializesFullStatusViewAndRequiresViewPermission() throws Exception {
        UpgradeJobView latest = job(UpgradeJobStatus.SUCCEEDED, 100);
        when(repository.findLatestJob()).thenReturn(Optional.of(latest));

        mvc.perform(get("/api/v1/system-updates/status").principal(adminPrincipal))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.currentVersion").value("1.0.0"))
                .andExpect(jsonPath("$.settings.autoCheckEnabled").value(true))
                .andExpect(jsonPath("$.settings.channel").value("STABLE"))
                .andExpect(jsonPath("$.settings.checkIntervalHours").value(24))
                .andExpect(jsonPath("$.checkState.status").value("UPDATE_AVAILABLE"))
                .andExpect(jsonPath("$.updateAvailable").value(true))
                .andExpect(jsonPath("$.latestRelease.tagName").value("v1.2.0"))
                .andExpect(jsonPath("$.latestRelease.version").value("1.2.0"))
                .andExpect(jsonPath("$.latestRelease.name").value("Humite v1.2.0"))
                .andExpect(jsonPath("$.latestRelease.body").value("## Changelog"))
                .andExpect(jsonPath("$.latestRelease.htmlUrl").value("https://github.com/johntao2004/Humite/releases/tag/v1.2.0"))
                .andExpect(jsonPath("$.latestRelease.prerelease").value(false))
                .andExpect(jsonPath("$.upgradeCapability.supported").value(true))
                .andExpect(jsonPath("$.upgradeCapability.mode").value("SIMULATED"))
                .andExpect(jsonPath("$.upgradeCapability.runtime").value("LOCAL"))
                .andExpect(jsonPath("$.activeUpgrade").value(nullValue()))
                .andExpect(jsonPath("$.latestUpgrade.status").value("SUCCEEDED"));

        verify(permissions).require(adminPrincipal, "settings.updates.view");
    }

    @Test
    void settingsUpdatesPersistAndRejectInvalidChannelIntervalOrMalformedJsonWithLocalizedCodes() throws Exception {
        SystemUpdateStateRecord updatedState = new SystemUpdateStateRecord(
                false, UpdateChannel.PRERELEASE, 12, NOW, null,
                CheckStatus.UPDATE_AVAILABLE, null, null, null, "\"etag\"",
                "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                null, ADMIN_ID, NOW
        );
        when(repository.updateSettings(false, UpdateChannel.PRERELEASE, 12, true, false, ADMIN_ID))
                .thenReturn(updatedState);

        mvc.perform(put("/api/v1/system-updates/settings")
                        .principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"autoCheckEnabled\":false,\"channel\":\"PRERELEASE\",\"checkIntervalHours\":12}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.settings.autoCheckEnabled").value(false))
                .andExpect(jsonPath("$.settings.channel").value("PRERELEASE"))
                .andExpect(jsonPath("$.settings.checkIntervalHours").value(12));

        verify(permissions).require(adminPrincipal, "settings.updates.manage");

        mvc.perform(put("/api/v1/system-updates/settings")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"checkIntervalHours\":0}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CHECK_INTERVAL"))
                .andExpect(jsonPath("$.detail").value("Auto-check interval must be between 1 and 168 hours."));

        mvc.perform(put("/api/v1/system-updates/settings")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"checkIntervalHours\":169}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_CHECK_INTERVAL"))
                .andExpect(jsonPath("$.detail").value("自动检查间隔必须为 1 至 168 小时。"));

        mvc.perform(put("/api/v1/system-updates/settings")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"channel\":\"BETA\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_UPDATE_CHANNEL"))
                .andExpect(jsonPath("$.detail").value("Update channel must be STABLE or PRERELEASE."));

        mvc.perform(put("/api/v1/system-updates/settings")
                        .principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{invalid-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    @Test
    void checkNowAcceptsEmptyAndEmptyJsonBodyAndSurfacesRateLimitDiagnostics() throws Exception {
        OffsetDateTime resetAt = NOW.plusMinutes(15);
        SystemUpdateStateRecord rateLimitedState = new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, NOW, null,
                CheckStatus.RATE_LIMITED, "GITHUB_RATE_LIMITED", "Rate limited", resetAt, "\"etag\"",
                "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                null, ADMIN_ID, NOW
        );
        when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"etag\""))
                .thenReturn(new FetchOutcome(FetchStatus.RATE_LIMITED, null, null, "GITHUB_RATE_LIMITED", "Rate limited", resetAt));
        when(repository.recordCheckError(any(), any(), any(), any(), any(), any()))
                .thenReturn(rateLimitedState);

        mvc.perform(post("/api/v1/system-updates/check")
                        .principal(adminPrincipal))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.checkState.status").value("RATE_LIMITED"))
                .andExpect(jsonPath("$.checkState.errorCode").value("GITHUB_RATE_LIMITED"));

        mvc.perform(post("/api/v1/system-updates/check")
                        .principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.checkState.status").value("RATE_LIMITED"));

        verify(permissions, org.mockito.Mockito.times(2)).require(adminPrincipal, "settings.updates.manage");
    }

    @Test
    void statusAndCheckDynamicallyLocalizeCheckErrorsAcrossRequestLocales() throws Exception {
        OffsetDateTime resetAt = NOW.plusMinutes(15);
        SystemUpdateStateRecord staleZhRateLimitedState = new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, NOW, null,
                CheckStatus.RATE_LIMITED, "GITHUB_RATE_LIMITED",
                "更新检查服务暂时繁忙，系统将在冷却后自动重试。", resetAt, "\"etag\"",
                "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                null, ADMIN_ID, NOW
        );
        when(releaseClient.fetchLatest(UpdateChannel.STABLE, "\"etag\""))
                .thenReturn(new FetchOutcome(
                        FetchStatus.RATE_LIMITED, null, null, "GITHUB_RATE_LIMITED", "API rate limit exceeded", resetAt));
        when(repository.recordCheckError(any(), any(), any(), any(), any(), any()))
                .thenReturn(staleZhRateLimitedState);
        when(repository.ensureAndGetState()).thenReturn(staleZhRateLimitedState);

        mvc.perform(post("/api/v1/system-updates/check")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.checkState.status").value("RATE_LIMITED"))
                .andExpect(jsonPath("$.checkState.errorDetail")
                        .value("更新检查服务暂时繁忙，系统将在冷却后自动重试。"));

        mvc.perform(get("/api/v1/system-updates/status")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.checkState.status").value("RATE_LIMITED"))
                .andExpect(jsonPath("$.checkState.errorDetail")
                        .value("Update service is temporarily busy. Checks will resume automatically after cooldown."));

        record StatusLocaleExpectation(
                CheckStatus status,
                String errorCode,
                String staleDetail,
                String expectedEn,
                String expectedZh) {
        }
        List<StatusLocaleExpectation> expectations = List.of(
                new StatusLocaleExpectation(
                        CheckStatus.RATE_LIMITED,
                        "GITHUB_RATE_LIMITED",
                        "raw stale",
                        "Update service is temporarily busy. Checks will resume automatically after cooldown.",
                        "更新检查服务暂时繁忙，系统将在冷却后自动重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.TIMEOUT,
                        "GITHUB_TIMEOUT",
                        "raw stale",
                        "Timed out connecting to the update source. Please check network connectivity and retry.",
                        "连接更新源超时，请检查网络连接或镜像配置后重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.INVALID_RESPONSE,
                        "GITHUB_INVALID_JSON",
                        "raw stale",
                        "Failed to parse the update manifest. Please try again later.",
                        "更新清单解析失败，请稍后重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.INVALID_RESPONSE,
                        "GITHUB_RESPONSE_TOO_LARGE",
                        "raw stale",
                        "Update manifest exceeded the safety size limit.",
                        "更新清单体积超出安全限制，已安全忽略。"),
                new StatusLocaleExpectation(
                        CheckStatus.INVALID_RESPONSE,
                        "GITHUB_INVALID_PAYLOAD",
                        "raw stale",
                        "Update manifest format was unexpected. Please try again later.",
                        "更新清单格式不符合预期，请稍后重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.UNAVAILABLE,
                        "GITHUB_HTTP_502",
                        "raw HTTP 502",
                        "Update source returned an unexpected status (HTTP 502). Please try again later.",
                        "更新源返回了异常状态（HTTP 502），请稍后重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.UNAVAILABLE,
                        "GITHUB_UNREACHABLE",
                        "raw unreachable",
                        "Unable to reach the update source right now. Automatic checks will retry later.",
                        "暂时无法连接更新源，系统将按计划自动重试。"),
                new StatusLocaleExpectation(
                        CheckStatus.UNAVAILABLE,
                        "GITHUB_HTTP_",
                        "raw malformed code",
                        "Unable to reach the update source right now. Automatic checks will retry later.",
                        "暂时无法连接更新源，系统将按计划自动重试。")
        );

        for (StatusLocaleExpectation item : expectations) {
            when(repository.ensureAndGetState()).thenReturn(new SystemUpdateStateRecord(
                    true, UpdateChannel.STABLE, 24, NOW, null,
                    item.status(), item.errorCode(), item.staleDetail(), null, "\"etag\"",
                    "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                    "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                    null, ADMIN_ID, NOW
            ));

            mvc.perform(get("/api/v1/system-updates/status")
                            .principal(adminPrincipal)
                            .header("X-Humite-Locale", "en"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.checkState.status").value(item.status().name()))
                    .andExpect(jsonPath("$.checkState.errorDetail").value(item.expectedEn()));

            mvc.perform(get("/api/v1/system-updates/status")
                            .principal(adminPrincipal)
                            .header("X-Humite-Locale", "zh-CN"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.checkState.status").value(item.status().name()))
                    .andExpect(jsonPath("$.checkState.errorDetail").value(item.expectedZh()));
        }

        for (CheckStatus nonErrorStatus : List.of(
                CheckStatus.IDLE, CheckStatus.UP_TO_DATE, CheckStatus.UPDATE_AVAILABLE)) {
            when(repository.ensureAndGetState()).thenReturn(new SystemUpdateStateRecord(
                    true, UpdateChannel.STABLE, 24, NOW, null,
                    nonErrorStatus, "GITHUB_TIMEOUT", "stale leak detail", null, "\"etag\"",
                    "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                    "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                    null, ADMIN_ID, NOW
            ));

            mvc.perform(get("/api/v1/system-updates/status")
                            .principal(adminPrincipal)
                            .header("X-Humite-Locale", "en"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.checkState.errorDetail").value(nullValue()));

            mvc.perform(get("/api/v1/system-updates/status")
                            .principal(adminPrincipal)
                            .header("X-Humite-Locale", "zh-CN"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.checkState.errorDetail").value(nullValue()));
        }
    }

    @Test
    void dismissPersistsTagAndValidatesBlankAndOversizedTags() throws Exception {
        SystemUpdateStateRecord dismissedState = new SystemUpdateStateRecord(
                true, UpdateChannel.STABLE, 24, NOW, null,
                CheckStatus.UPDATE_AVAILABLE, null, null, null, "\"etag\"",
                "v1.2.0", "1.2.0", "Humite v1.2.0", "## Changelog",
                "https://github.com/johntao2004/Humite/releases/tag/v1.2.0", false, NOW,
                "v1.2.0", ADMIN_ID, NOW
        );
        when(repository.dismissTag("v1.2.0", ADMIN_ID)).thenReturn(dismissedState);

        mvc.perform(post("/api/v1/system-updates/dismiss")
                        .principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tagName\":\" v1.2.0 \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dismissedTag").value("v1.2.0"));

        mvc.perform(post("/api/v1/system-updates/dismiss")
                        .principal(adminPrincipal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tagName\":\"   \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_RELEASE_TAG"))
                .andExpect(jsonPath("$.detail").value("Release tag format is invalid."));

        String oversizedTag = "v" + "1".repeat(100);
        mvc.perform(post("/api/v1/system-updates/dismiss")
                        .principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"tagName\":\"" + oversizedTag + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));
    }

    @Test
    void upgradeReturns202ForEmptyEmptyObjectAndTargetTagAnd409OnRestrictedOrInvalidStates() throws Exception {
        UpgradeJobView pending = job(UpgradeJobStatus.PENDING, 0);
        when(repository.createActiveJob(
                eq("v1.2.0"), eq("1.2.0"), eq("1.0.0"), eq(UpdateChannel.STABLE),
                eq(UpgradeStrategy.SIMULATED), anyString(), anyList(), eq(ADMIN_ID)))
                .thenReturn(pending);

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.id").value(pending.id().toString()))
                .andExpect(jsonPath("$.targetTag").value("v1.2.0"))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.progressPercent").value(0))
                .andExpect(jsonPath("$.manualSteps").isArray());

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.targetTag").value("v1.2.0"));

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetTag\":\"v1.2.0\"}"))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.targetTag").value("v1.2.0"));

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{bad-json"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"));

        // Restricted environment -> 409 ProblemDetail with localized detail + reasonCode + manualSteps
        when(environmentDetector.detect("v1.2.0")).thenReturn(new UpgradeCapability(
                false,
                "RESTRICTED",
                "DOCKER",
                "DOCKER_SOCKET_MISSING",
                "Docker socket unavailable",
                List.of(new ManualUpgradeStep("Pull image", "Pull the latest Humite image", "docker compose pull && docker compose up -d"))
        ));

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UPGRADE_ENVIRONMENT_RESTRICTED"))
                .andExpect(jsonPath("$.detail").value("In-app upgrade is unavailable in the current runtime environment: Docker socket unavailable"))
                .andExpect(jsonPath("$.reasonCode").value("DOCKER_SOCKET_MISSING"))
                .andExpect(jsonPath("$.manualSteps[0].title").value("Pull image"))
                .andExpect(jsonPath("$.manualSteps[0].description").value("Pull the latest Humite image"))
                .andExpect(jsonPath("$.manualSteps[0].command").value("docker compose pull && docker compose up -d"));

        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UPGRADE_ENVIRONMENT_RESTRICTED"))
                .andExpect(jsonPath("$.detail").value("当前运行环境受限，无法执行应用内自动升级：Docker socket unavailable"))
                .andExpect(jsonPath("$.reasonCode").value("DOCKER_SOCKET_MISSING"));

        // Target mismatch / no update available -> 409 UPDATE_NOT_AVAILABLE
        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetTag\":\"v9.9.9\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UPDATE_NOT_AVAILABLE"))
                .andExpect(jsonPath("$.detail").value("No matching update version is currently available to install."));

        // Active job already running -> 409 UPGRADE_ALREADY_IN_PROGRESS
        when(repository.findActiveJob()).thenReturn(Optional.of(job(UpgradeJobStatus.PULLING, 40)));
        mvc.perform(post("/api/v1/system-updates/upgrade").principal(adminPrincipal)
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UPGRADE_ALREADY_IN_PROGRESS"))
                .andExpect(jsonPath("$.detail").value("A system upgrade job is already in progress. Please wait for it to finish."));
    }

    @Test
    void currentUpgradeReturnsJobNullOrJobPayload() throws Exception {
        mvc.perform(get("/api/v1/system-updates/upgrade/current").principal(adminPrincipal))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.job").value(nullValue()));

        UpgradeJobView active = job(UpgradeJobStatus.APPLYING, 75);
        when(repository.findActiveJob()).thenReturn(Optional.of(active));

        mvc.perform(get("/api/v1/system-updates/upgrade/current").principal(adminPrincipal))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.job.id").value(active.id().toString()))
                .andExpect(jsonPath("$.job.status").value("APPLYING"))
                .andExpect(jsonPath("$.job.progressPercent").value(75));

        verify(permissions, org.mockito.Mockito.times(2)).require(adminPrincipal, "settings.updates.view");
    }

    private static SystemUpdateStateRecord availableState() {
        return new SystemUpdateStateRecord(
                true,
                UpdateChannel.STABLE,
                24,
                NOW,
                null,
                CheckStatus.UPDATE_AVAILABLE,
                null,
                null,
                null,
                "\"etag\"",
                "v1.2.0",
                "1.2.0",
                "Humite v1.2.0",
                "## Changelog",
                "https://github.com/johntao2004/Humite/releases/tag/v1.2.0",
                false,
                NOW,
                null,
                ADMIN_ID,
                NOW
        );
    }

    private static UpgradeJobView job(UpgradeJobStatus status, int progress) {
        return new UpgradeJobView(
                UUID.fromString("00000000-0000-0000-0000-000000000222"),
                "v1.2.0",
                "1.2.0",
                "1.0.0",
                UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED,
                status,
                status.name(),
                progress,
                null,
                null,
                null,
                List.of(),
                ADMIN_ID,
                NOW,
                status == UpgradeJobStatus.SUCCEEDED ? NOW : null,
                NOW
        );
    }
}
