package com.elexvx.humite.users;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.MustChangePasswordFilter;
import com.elexvx.humite.auth.PasswordPolicyService;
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
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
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
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(UserManagementI18nTest.Config.class)
@ActiveProfiles("api")
class UserManagementI18nTest {
    private static final UUID OWNER_ID = UUID.fromString("00000000-0000-0000-0000-000000000010");
    private static final UUID ADMIN_ID = UUID.fromString("00000000-0000-0000-0000-000000000020");
    private static final UUID ADMIN2_ID = UUID.fromString("00000000-0000-0000-0000-000000000021");
    private static final UUID MEMBER_ID = UUID.fromString("00000000-0000-0000-0000-000000000030");
    private static final UUID MISSING_ID = UUID.fromString("00000000-0000-0000-0000-000000000099");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, UserController.class, UserRoleController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            var owner = new HumiteUser(OWNER_ID, "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE, false, null, null, null);
            var admin = new HumiteUser(ADMIN_ID, "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, null);
            var admin2 = new HumiteUser(ADMIN2_ID, "admin2", "Admin2", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, null);
            var member = new HumiteUser(MEMBER_ID, "member", "Member", "hash", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, null);

            when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
            when(users.findByUsername("admin")).thenReturn(Optional.of(admin));
            when(users.findByUsername("admin2")).thenReturn(Optional.of(admin2));
            when(users.findByUsername("member")).thenReturn(Optional.of(member));
            when(users.findByUsername("existing")).thenReturn(Optional.of(member));

            when(users.findById(OWNER_ID)).thenReturn(Optional.of(owner));
            when(users.findById(ADMIN_ID)).thenReturn(Optional.of(admin));
            when(users.findById(ADMIN2_ID)).thenReturn(Optional.of(admin2));
            when(users.findById(MEMBER_ID)).thenReturn(Optional.of(member));
            when(users.findById(MISSING_ID)).thenReturn(Optional.empty());
            return users;
        }

        @Bean
        UserRoleService userRoleService(UserRepository users) {
            return new UserRoleService(users, mock(AuditService.class));
        }

        @Bean
        PasswordEncoder passwordEncoder() {
            return mock(PasswordEncoder.class);
        }

        @Bean
        AuditService auditService() {
            return mock(AuditService.class);
        }

        @Bean
        PasswordPolicyService passwordPolicy() {
            var service = mock(PasswordPolicyService.class);
            when(service.temporaryPassword()).thenReturn("TempPass123!");
            return service;
        }

        @Bean
        SiteSettingsService siteSettings() {
            var service = mock(SiteSettingsService.class);
            when(service.current()).thenReturn(new SiteSettingsService.Settings(
                    "Humite", "", "", "", "", false, true, "", "", "", "", "zh-CN"));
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
        RolePermissionService permissions() {
            var service = mock(RolePermissionService.class);
            when(service.snapshot(any())).thenAnswer(inv -> {
                java.security.Principal p = inv.getArgument(0);
                if (p == null) {
                    return new RolePermissionService.Snapshot(UserRole.GUEST, 0L, Set.of());
                }
                if ("owner".equals(p.getName())) {
                    return new RolePermissionService.Snapshot(UserRole.OWNER, 0L,
                            Set.of("settings.users.view", "settings.users.create", "settings.users.manage", "roles.manage"));
                }
                return new RolePermissionService.Snapshot(UserRole.ADMIN, 0L,
                        Set.of("settings.users.view", "settings.users.create", "settings.users.manage"));
            });
            return service;
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    UserRepository users;
    @Autowired
    PasswordEncoder passwordEncoder;
    @Autowired
    AuditService auditService;
    @Autowired
    PasswordPolicyService passwordPolicy;
    @Autowired
    SessionLifecycleService sessionLifecycle;
    @Autowired
    UserRoleService userRoleService;
    MockMvc mvc;

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void cleanup() {
        LocaleContextHolder.resetLocaleContext();
        RequestContextHolder.resetRequestAttributes();
    }

    @Test
    void userControllerExceptionsAreLocalizedInChineseAndEnglish() throws Exception {
        // OWNER_CREATION_FORBIDDEN
        mvc.perform(post("/api/v1/users")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"newowner\",\"displayName\":\"New Owner\",\"role\":\"OWNER\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_CREATION_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("Only one site owner account can exist in the system."));

        // OWNER_REQUIRED when ADMIN tries to create ADMIN
        mvc.perform(post("/api/v1/users")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"newadmin\",\"displayName\":\"New Admin\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("只有站点所有者可以创建管理员。"));

        mvc.perform(post("/api/v1/users")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"newadmin\",\"displayName\":\"New Admin\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("Only the site owner can create administrator accounts."));

        // USERNAME_EXISTS
        mvc.perform(post("/api/v1/users")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"existing\",\"displayName\":\"Existing\",\"role\":\"MEMBER\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("USERNAME_EXISTS"))
                .andExpect(jsonPath("$.detail").value("This username is already taken."));

        // USER_NOT_FOUND
        mvc.perform(patch("/api/v1/users/" + MISSING_ID + "/status")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("User not found."));

        // OWNER_DISABLE_FORBIDDEN
        mvc.perform(patch("/api/v1/users/" + OWNER_ID + "/status")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_DISABLE_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("The site owner account cannot be disabled."));

        // SELF_DISABLE_FORBIDDEN (direct controller check when actor and target share ID and target is non-owner)
        var directController = new UserController(users, passwordEncoder, auditService, passwordPolicy, sessionLifecycle);
        RequestContextHolder.resetRequestAttributes();
        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException selfDisableZh = assertThrows(ApiException.class,
                () -> directController.toggle(MEMBER_ID, () -> "member"));
        assertThat(selfDisableZh.code()).isEqualTo("SELF_DISABLE_FORBIDDEN");
        assertThat(selfDisableZh.getMessage()).isEqualTo("不能停用当前登录账户。");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException selfDisableEn = assertThrows(ApiException.class,
                () -> directController.toggle(MEMBER_ID, () -> "member"));
        assertThat(selfDisableEn.code()).isEqualTo("SELF_DISABLE_FORBIDDEN");
        assertThat(selfDisableEn.getMessage()).isEqualTo("You cannot disable the currently signed-in account.");

        // SELF_RESET_FORBIDDEN
        mvc.perform(post("/api/v1/users/" + OWNER_ID + "/temporary-password")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SELF_RESET_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("Please change your own password from your profile settings."));

        // SELF_REVOKE_FORBIDDEN
        mvc.perform(post("/api/v1/users/" + OWNER_ID + "/sessions/revoke")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SELF_REVOKE_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("You cannot revoke your current session from user management."));

        // ADMIN managing another ADMIN -> OWNER_REQUIRED
        mvc.perform(post("/api/v1/users/" + ADMIN2_ID + "/sessions/revoke")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("Administrators can only manage member accounts."));

        // DELETE user: missing target, owner protected, self delete protected, admin without roles.manage, and owner delete succeeds
        mvc.perform(delete("/api/v1/users/" + MISSING_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("User not found."));

        mvc.perform(delete("/api/v1/users/" + OWNER_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_DELETE_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("站点所有者账户不能删除。"));

        mvc.perform(delete("/api/v1/users/" + OWNER_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_DELETE_FORBIDDEN"))
                .andExpect(jsonPath("$.detail").value("The site owner account cannot be deleted."));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException selfDeleteZh = assertThrows(ApiException.class,
                () -> directController.delete(MEMBER_ID, () -> "member"));
        assertThat(selfDeleteZh.code()).isEqualTo("SELF_DELETE_FORBIDDEN");
        assertThat(selfDeleteZh.getMessage()).isEqualTo("不能删除当前登录账户。");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException selfDeleteEn = assertThrows(ApiException.class,
                () -> directController.delete(MEMBER_ID, () -> "member"));
        assertThat(selfDeleteEn.code()).isEqualTo("SELF_DELETE_FORBIDDEN");
        assertThat(selfDeleteEn.getMessage()).isEqualTo("You cannot delete the currently signed-in account.");

        mvc.perform(delete("/api/v1/users/" + ADMIN2_ID)
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_REQUIRED"));

        mvc.perform(delete("/api/v1/users/" + MEMBER_ID)
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isNoContent());
        verify(users).deleteUser(MEMBER_ID, OWNER_ID, "member");
    }

    @Test
    void userRoleServiceExceptionsAreLocalizedInChineseAndEnglish() throws Exception {
        // USER_NOT_FOUND
        mvc.perform(patch("/api/v1/users/" + MISSING_ID + "/role")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRole\":\"MEMBER\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOT_FOUND"))
                .andExpect(jsonPath("$.detail").value("User not found."));

        // OWNER_REQUIRED (UserRoleService direct check)
        RequestContextHolder.resetRequestAttributes();
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException roleOwnerEn = assertThrows(ApiException.class,
                () -> userRoleService.change(MEMBER_ID, UserRole.MEMBER, UserRole.ADMIN, () -> "admin"));
        assertThat(roleOwnerEn.code()).isEqualTo("OWNER_REQUIRED");
        assertThat(roleOwnerEn.getMessage()).isEqualTo("Only the site owner can change user roles.");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException roleOwnerZh = assertThrows(ApiException.class,
                () -> userRoleService.change(MEMBER_ID, UserRole.MEMBER, UserRole.ADMIN, () -> "admin"));
        assertThat(roleOwnerZh.code()).isEqualTo("OWNER_REQUIRED");
        assertThat(roleOwnerZh.getMessage()).isEqualTo("只有站点所有者可以调整用户角色。");

        // RolePermissionFilter rejects admin lacking roles.manage with localized 403
        mvc.perform(patch("/api/v1/users/" + MEMBER_ID + "/role")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRole\":\"MEMBER\",\"role\":\"ADMIN\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"))
                .andExpect(jsonPath("$.detail").value("Your current role does not have permission for this feature."));

        // OWNER_ROLE_FIXED
        mvc.perform(patch("/api/v1/users/" + MEMBER_ID + "/role")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"expectedRole\":\"MEMBER\",\"role\":\"OWNER\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("OWNER_ROLE_FIXED"))
                .andExpect(jsonPath("$.detail").value("The site owner role cannot be changed through this entry point."));

        // GUEST role cannot be assigned to user accounts
        mvc.perform(post("/api/v1/users")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"guestuser\",\"displayName\":\"Guest User\",\"role\":\"GUEST\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_USER_ROLE"));
    }
}
