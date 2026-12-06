package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.AuthController;
import com.elexvx.humite.auth.LoginRateLimiter;
import com.elexvx.humite.auth.MustChangePasswordFilter;
import com.elexvx.humite.auth.PasswordPolicyService;
import com.elexvx.humite.auth.RolePermissionController;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.auth.SecurityConfig;
import com.elexvx.humite.auth.SessionLifecycleService;
import com.elexvx.humite.auth.SessionLifetimeFilter;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.I18nConfig;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStateView;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.ReleaseSummaryView;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStatusView;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateSettingsView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsController;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(SystemUpdateControllerAuthorizationTest.Config.class)
@ActiveProfiles("api")
class SystemUpdateControllerAuthorizationTest {
    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, SystemUpdateController.class, AuthController.class,
            SiteSettingsController.class, RolePermissionController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        AtomicReference<String> storedGrants() {
            return new AtomicReference<>("{\"_permissionModelVersion\":5,\"grants\":{}}");
        }

        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE,
                    false, null, null, "en")));
            when(users.findByUsername("admin")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                    false, null, null, "en")));
            when(users.findByUsername("member")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "member", "Member", "hash", UserRole.MEMBER, UserStatus.ACTIVE,
                    false, null, null, "en")));
            return users;
        }

        @Bean
        AuditService auditService() {
            return mock(AuditService.class);
        }

        @Bean
        RolePermissionService rolePermissionService(
                UserRepository users,
                AuditService audit,
                AtomicReference<String> storedGrants) {
            DSLContext dsl = mock(DSLContext.class);
            Record row = mock(Record.class);
            when(dsl.fetchOne("select revision, grants::text as grants from role_permission_policy where id = 1"))
                    .thenReturn(row);
            when(row.get("revision", Long.class)).thenReturn(1L);
            when(row.get("grants", String.class)).thenAnswer(inv -> storedGrants.get());
            return new RolePermissionService(dsl, users, audit);
        }

        @Bean
        SiteSettingsService siteSettings() {
            var service = mock(SiteSettingsService.class);
            when(service.current()).thenReturn(new SiteSettingsService.Settings(
                    "Humite", "Tag", "Desc", "Keywords", "", false, true, "", "", "", "", "zh-CN"));
            return service;
        }

        @Bean
        SessionLifecycleService sessionLifecycle() {
            var service = mock(SessionLifecycleService.class);
            when(service.status(any())).thenReturn(new SessionLifecycleService.Status(Long.MAX_VALUE, false, 0L));
            return service;
        }

        @Bean
        SessionLifetimeFilter sessionLifetimeFilter(SessionLifecycleService service, SecurityProblemWriter writer) {
            return new SessionLifetimeFilter(service, writer);
        }

        @Bean
        MustChangePasswordFilter mustChangePasswordFilter(UserRepository users, SecurityProblemWriter writer) {
            return new MustChangePasswordFilter(users, writer);
        }

        @Bean
        LoginRateLimiter loginRateLimiter() {
            return mock(LoginRateLimiter.class);
        }

        @Bean
        PasswordPolicyService passwordPolicyService() {
            return mock(PasswordPolicyService.class);
        }

        @Bean
        SystemUpdateService systemUpdateService() {
            return mock(SystemUpdateService.class);
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    AtomicReference<String> storedGrants;
    @Autowired
    SystemUpdateService systemUpdateService;
    @Autowired
    UserRepository userRepository;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        storedGrants.set("{\"_permissionModelVersion\":5,\"grants\":{}}");
        reset(systemUpdateService);
        when(systemUpdateService.status()).thenReturn(sampleStatus());
        when(systemUpdateService.updateSettings(any(), any())).thenReturn(sampleStatus());
        when(systemUpdateService.checkNow(any())).thenReturn(sampleStatus());
        when(systemUpdateService.dismiss(anyString(), any())).thenReturn(sampleStatus());
        when(systemUpdateService.triggerUpgrade(any(), any())).thenReturn(sampleJob());
        when(systemUpdateService.currentUpgrade()).thenReturn(Optional.of(sampleJob()));
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void anonymousCallersAreRejectedWith401AcrossAllEndpoints() throws Exception {
        mvc.perform(get("/api/v1/system-updates/status")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(get("/api/v1/system-updates/upgrade/current")).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(put("/api/v1/system-updates/settings").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"STABLE\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(post("/api/v1/system-updates/check").with(csrf()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(post("/api/v1/system-updates/dismiss").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"tagName\":\"v1.2.0\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(post("/api/v1/system-updates/upgrade").with(csrf()))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));

        verify(systemUpdateService, never()).status();
        verify(systemUpdateService, never()).currentUpgrade();
        verify(systemUpdateService, never()).updateSettings(any(), any());
        verify(systemUpdateService, never()).checkNow(any());
        verify(systemUpdateService, never()).dismiss(any(), any());
        verify(systemUpdateService, never()).triggerUpgrade(any(), any());
    }

    @Test
    void memberIsBlockedByDefaultAndAuthorizedWhenGrantedUpdatePermissions() throws Exception {
        mvc.perform(get("/api/v1/system-updates/status").with(user("member").roles("MEMBER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(put("/api/v1/system-updates/settings").with(user("member").roles("MEMBER")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"STABLE\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("member").roles("MEMBER")).with(csrf()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        storedGrants.set("""
                {"_permissionModelVersion":7,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view","settings.updates.view","settings.updates.manage"],"GUEST":["library.view"]}}
                """);

        mvc.perform(get("/api/v1/system-updates/status").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updateAvailable").value(true));
        mvc.perform(get("/api/v1/system-updates/upgrade/current").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.job.targetTag").value("v1.2.0"));
        mvc.perform(put("/api/v1/system-updates/settings").with(user("member").roles("MEMBER")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"STABLE\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/check").with(user("member").roles("MEMBER")).with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/dismiss").with(user("member").roles("MEMBER")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"tagName\":\"v1.2.0\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("member").roles("MEMBER")).with(csrf()))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.targetTag").value("v1.2.0"));
    }

    @Test
    void mutationsRequireCsrfToken() throws Exception {
        mvc.perform(put("/api/v1/system-updates/settings").with(user("owner").roles("OWNER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"STABLE\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mvc.perform(post("/api/v1/system-updates/check").with(user("owner").roles("OWNER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mvc.perform(post("/api/v1/system-updates/dismiss").with(user("owner").roles("OWNER"))
                        .contentType(MediaType.APPLICATION_JSON).content("{\"tagName\":\"v1.2.0\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("owner").roles("OWNER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));
    }

    @Test
    void adminWithRevokedOrViewOnlyPermissionsIsEnforcedAtV5() throws Exception {
        storedGrants.set("""
                {"_permissionModelVersion":5,"grants":{"ADMIN":["library.view"]}}
                """);
        mvc.perform(get("/api/v1/system-updates/status").with(user("admin").roles("ADMIN")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(get("/api/v1/system-updates/upgrade/current").with(user("admin").roles("ADMIN")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/v1/system-updates/check").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        storedGrants.set("""
                {"_permissionModelVersion":5,"grants":{"ADMIN":["library.view","settings.updates.view"]}}
                """);
        mvc.perform(get("/api/v1/system-updates/status").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.updateAvailable").value(true));
        mvc.perform(get("/api/v1/system-updates/upgrade/current").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.job.targetTag").value("v1.2.0"));
        mvc.perform(put("/api/v1/system-updates/settings").with(user("admin").roles("ADMIN")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"STABLE\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/v1/system-updates/check").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/v1/system-updates/dismiss").with(user("admin").roles("ADMIN")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"tagName\":\"v1.2.0\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        // OWNER always retains access even when ADMIN is restricted.
        mvc.perform(get("/api/v1/system-updates/status").with(user("owner").roles("OWNER")))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("owner").roles("OWNER")).with(csrf()))
                .andExpect(status().isAccepted());
    }

    @Test
    void v4PolicyMigratesUpdateGrantsToAdminAndSupportsAllEndpointsIncludingRestricted409() throws Exception {
        storedGrants.set("""
                {"_permissionModelVersion":4,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view"]}}
                """);

        mvc.perform(get("/api/v1/system-updates/status").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.latestRelease.tagName").value("v1.2.0"));
        mvc.perform(get("/api/v1/system-updates/upgrade/current").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.job.status").value("PENDING"));
        mvc.perform(put("/api/v1/system-updates/settings").with(user("admin").roles("ADMIN")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"autoCheckEnabled\":false,\"channel\":\"PRERELEASE\",\"checkIntervalHours\":12}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/check").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/dismiss").with(user("admin").roles("ADMIN")).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"tagName\":\"v1.2.0\"}"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.targetTag").value("v1.2.0"));

        when(systemUpdateService.triggerUpgrade(any(), any())).thenThrow(ApiException.localizedConflictWithProperties(
                "UPGRADE_ENVIRONMENT_RESTRICTED",
                Map.of(
                        "reasonCode", "DOCKER_SOCKET_MISSING",
                        "manualSteps", List.of(new ManualUpgradeStep("Pull", "Pull latest image", "docker compose pull"))
                ),
                "error.updates.environment_restricted",
                "Docker socket unavailable"
        ));
        mvc.perform(post("/api/v1/system-updates/upgrade").with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("UPGRADE_ENVIRONMENT_RESTRICTED"))
                .andExpect(jsonPath("$.reasonCode").value("DOCKER_SOCKET_MISSING"))
                .andExpect(jsonPath("$.manualSteps[0].command").value("docker compose pull"));
    }

    @Test
    void sharedSessionPermissionsAndSiteSettingsEndpointsNeverLeakUpdateMetadataToMembersOrAnonymous() throws Exception {
        String memberSessionBody = mvc.perform(get("/api/v1/auth/session").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andReturn().getResponse().getContentAsString();
        assertNoUpdateLeak(memberSessionBody);

        String memberPermissionsBody = mvc.perform(get("/api/v1/auth/permissions").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.role").value("MEMBER"))
                .andReturn().getResponse().getContentAsString();
        assertThat(memberPermissionsBody).doesNotContain("settings.updates.view", "settings.updates.manage");

        String anonSiteSettings = mvc.perform(get("/api/v1/site-settings"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertNoUpdateLeak(anonSiteSettings);

        String memberSiteSettings = mvc.perform(get("/api/v1/site-settings").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertNoUpdateLeak(memberSiteSettings);
    }

    @Test
    void passwordChangeRequiredReturns428AndRolePermissionsRejectManageWithoutView() throws Exception {
        when(userRepository.findByUsername("tempadmin")).thenReturn(Optional.of(new HumiteUser(
                UUID.randomUUID(), "tempadmin", "Temp Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                true, null, null, "en")));

        mvc.perform(get("/api/v1/system-updates/status").with(user("tempadmin").roles("ADMIN")))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"));
        verify(systemUpdateService, never()).status();

        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"revision\":1,\"grants\":{\"ADMIN\":[\"settings.updates.manage\"],\"MEMBER\":[],\"GUEST\":[]}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PERMISSION_DEPENDENCY"));
    }

    private static void assertNoUpdateLeak(String body) {
        assertThat(body).doesNotContain(
                "latestRelease",
                "updateAvailable",
                "upgradeCapability",
                "checkState",
                "activeUpgrade",
                "latestUpgrade",
                "dismissedTag",
                "settings.updates");
    }

    private static SystemUpdateStatusView sampleStatus() {
        OffsetDateTime now = OffsetDateTime.of(2026, 11, 23, 20, 0, 0, 0, ZoneOffset.UTC);
        return new SystemUpdateStatusView(
                "1.0.0",
                new UpdateSettingsView(true, UpdateChannel.STABLE, 24),
                new CheckStateView(CheckStatus.UPDATE_AVAILABLE, now, null, null, null),
                true,
                new ReleaseSummaryView("v1.2.0", "1.2.0", "Humite v1.2.0", "## Notes", "https://example.com/v1.2.0", false, now),
                null,
                new UpgradeCapability(true, "SIMULATED", "LOCAL", null, null, List.of()),
                null,
                null
        );
    }

    private static UpgradeJobView sampleJob() {
        OffsetDateTime now = OffsetDateTime.of(2026, 11, 23, 20, 0, 0, 0, ZoneOffset.UTC);
        return new UpgradeJobView(
                UUID.fromString("00000000-0000-0000-0000-000000000123"),
                "v1.2.0",
                "1.2.0",
                "1.0.0",
                UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED,
                UpgradeJobStatus.PENDING,
                "Queued",
                0,
                null,
                null,
                null,
                List.of(),
                UUID.fromString("00000000-0000-0000-0000-000000000001"),
                now,
                null,
                now
        );
    }
}
