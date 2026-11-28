package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.I18nConfig;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(AuthPreferencesTest.Config.class)
@ActiveProfiles("api")
class AuthPreferencesTest {
    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, AuthController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        Map<String, HumiteUser> userStore() {
            return new ConcurrentHashMap<>();
        }

        @Bean
        UserRepository users(Map<String, HumiteUser> userStore) {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername(any())).thenAnswer(inv -> Optional.ofNullable(userStore.get(inv.getArgument(0))));
            when(users.updatePreferredLanguage(any(), any())).thenAnswer(inv -> {
                UUID id = inv.getArgument(0);
                String lang = inv.getArgument(1);
                for (var entry : userStore.entrySet()) {
                    if (entry.getValue().id().equals(id)) {
                        var current = entry.getValue();
                        var updated = new HumiteUser(
                                current.id(), current.username(), current.displayName(), current.passwordHash(),
                                current.role(), current.status(), current.mustChangePassword(),
                                current.createdAt(), current.lastLoginAt(), lang);
                        userStore.put(entry.getKey(), updated);
                        return updated;
                    }
                }
                throw new IllegalStateException("User not found: " + id);
            });
            return users;
        }

        @Bean
        PasswordEncoder passwordEncoder() {
            return mock(PasswordEncoder.class);
        }

        @Bean
        AuthenticationManager authenticationManager() {
            return mock(AuthenticationManager.class);
        }

        @Bean
        LoginRateLimiter rateLimiter() {
            return new LoginRateLimiter();
        }

        @Bean
        AuditService auditService() {
            return mock(AuditService.class);
        }

        @Bean
        PasswordPolicyService passwordPolicyService() {
            return mock(PasswordPolicyService.class);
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
            when(service.snapshot(any())).thenReturn(new RolePermissionService.Snapshot(UserRole.MEMBER, 0L, Set.of()));
            return service;
        }

        @Bean
        Probe probe() {
            return new Probe();
        }
    }

    @RestController
    static class Probe {
        @GetMapping("/api/v1/protected-probe")
        String protectedProbe() {
            return "ok";
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    Map<String, HumiteUser> userStore;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        userStore.clear();
        userStore.put("member", new HumiteUser(
                UUID.randomUUID(), "member", "Member", "hash",
                UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, null));
        userStore.put("temp_member", new HumiteUser(
                UUID.randomUUID(), "temp_member", "Temp Member", "temp-hash",
                UserRole.MEMBER, UserStatus.ACTIVE, true, null, null, null));
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void passwordlessPreferencesUpdatePersistsAndPreservesSessionAndSupportsResetToNull() throws Exception {
        var session = new MockHttpSession(null, "stable-session-id");
        session.setAttribute("preserveKey", "preserveValue");

        mvc.perform(get("/api/v1/auth/session").with(user("member").roles("MEMBER")).session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preferredLanguage").value(org.hamcrest.Matchers.nullValue()));

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"en\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preferredLanguage").value("en"));

        assertThat(session.isInvalid()).isFalse();
        assertThat(session.getId()).isEqualTo("stable-session-id");
        assertThat(session.getAttribute("preserveKey")).isEqualTo("preserveValue");
        assertThat(userStore.get("member").preferredLanguage()).isEqualTo("en");

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"zh-CN\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preferredLanguage").value("zh-CN"));

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"   \"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preferredLanguage").value(org.hamcrest.Matchers.nullValue()));

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":null}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preferredLanguage").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void enforcesAuthCsrfValidationAndAllowsTempPasswordUsersToSwitchLanguage() throws Exception {
        mvc.perform(put("/api/v1/auth/preferences")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"en\"}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"en\"}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCESS_DENIED"));

        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"fr\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_PREFERRED_LANGUAGE"))
                .andExpect(jsonPath("$.detail").value("Unsupported language preference. Only Chinese (zh-CN) or English (en) is supported."));

        // Temp-password user can switch UI language while remaining blocked on other protected endpoints.
        mvc.perform(put("/api/v1/auth/preferences")
                        .with(user("temp_member").roles("MEMBER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preferredLanguage\":\"en\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mustChangePassword").value(true))
                .andExpect(jsonPath("$.preferredLanguage").value("en"));

        mvc.perform(get("/api/v1/protected-probe").with(user("temp_member").roles("MEMBER")))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"))
                .andExpect(jsonPath("$.detail").value("A temporary password can only be used for initial sign-in."));
    }
}
