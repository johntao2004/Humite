package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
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
import com.elexvx.humite.vault.VaultAccessConfiguration;
import jakarta.servlet.http.HttpSession;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.ObjectInputStream;
import java.io.ObjectOutputStream;
import java.io.Serializable;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.BadCredentialsException;
import org.springframework.security.authentication.DisabledException;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(LoginTwoFactorControllerTest.Config.class)
@ActiveProfiles("api")
class LoginTwoFactorControllerTest {
    private static final UUID BOUND_ID = UUID.fromString("00000000-0000-0000-0000-000000000021");
    private static final UUID UNBOUND_ID = UUID.fromString("00000000-0000-0000-0000-000000000022");
    private static final UUID TEMP_ID = UUID.fromString("00000000-0000-0000-0000-000000000023");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({
            I18nConfig.class,
            SecurityConfig.class,
            TwoFactorController.class,
            VaultAccessConfiguration.class,
            ApiExceptionHandler.class,
            HumiteMessages.class,
            RequestLocaleResolver.class,
            HumiteLocaleFilter.class,
            SecurityProblemWriter.class
    })
    static class Config {
        @Bean
        AtomicLong nowMillis() {
            return new AtomicLong(Instant.parse("2026-11-25T12:00:00Z").toEpochMilli());
        }

        @Bean
        Clock testClock(AtomicLong nowMillis) {
            return new Clock() {
                @Override
                public ZoneId getZone() {
                    return ZoneOffset.UTC;
                }

                @Override
                public Clock withZone(ZoneId zone) {
                    return this;
                }

                @Override
                public Instant instant() {
                    return Instant.ofEpochMilli(nowMillis.get());
                }
            };
        }

        @Bean
        Map<String, HumiteUser> userStore() {
            return new ConcurrentHashMap<>();
        }

        @Bean
        AtomicLong sessionExpiresAt() {
            return new AtomicLong(Long.MAX_VALUE);
        }

        @Bean
        AtomicBoolean loginTwoFactorEnabled() {
            return new AtomicBoolean(false);
        }

        @Bean
        UserRepository users(Map<String, HumiteUser> userStore) {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername(anyString())).thenAnswer(inv -> Optional.ofNullable(userStore.get(inv.getArgument(0))));
            when(users.findById(any(UUID.class))).thenAnswer(inv -> {
                UUID id = inv.getArgument(0);
                return userStore.values().stream().filter(u -> u.id().equals(id)).findFirst();
            });
            when(users.updatePasswordIfCurrent(any(), any(), any())).thenAnswer(inv -> {
                UUID id = inv.getArgument(0);
                String expected = inv.getArgument(1);
                String nextHash = inv.getArgument(2);
                for (var entry : userStore.entrySet()) {
                    var u = entry.getValue();
                    if (u.id().equals(id) && u.passwordHash().equals(expected) && u.status() == UserStatus.ACTIVE) {
                        userStore.put(entry.getKey(), new HumiteUser(
                                u.id(), u.username(), u.displayName(), nextHash, u.role(), u.status(), false, u.createdAt(), u.lastLoginAt(), u.preferredLanguage()));
                        return true;
                    }
                }
                return false;
            });
            return users;
        }

        @Bean
        PasswordEncoder passwordEncoder() {
            return new PasswordEncoder() {
                @Override
                public String encode(CharSequence rawPassword) {
                    return "hash:" + rawPassword;
                }

                @Override
                public boolean matches(CharSequence rawPassword, String encodedPassword) {
                    return ("hash:" + rawPassword).equals(encodedPassword);
                }
            };
        }

        @Bean
        AuthenticationManager authenticationManager(Map<String, HumiteUser> userStore, PasswordEncoder encoder) {
            return authentication -> {
                String name = authentication.getName();
                HumiteUser user = userStore.get(name);
                if (user == null || !encoder.matches(String.valueOf(authentication.getCredentials()), user.passwordHash())) {
                    throw new BadCredentialsException("bad credentials");
                }
                if (user.status() != UserStatus.ACTIVE) {
                    throw new DisabledException("disabled");
                }
                return UsernamePasswordAuthenticationToken.authenticated(name, null, List.of());
            };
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
        TwoFactorService twoFactorService(AtomicBoolean loginTwoFactorEnabled) {
            var service = mock(TwoFactorService.class);
            when(service.isLoginTwoFactorEnabled()).thenAnswer(inv -> loginTwoFactorEnabled.get());
            return service;
        }

        @Bean
        AuthController authController(
                UserRepository users,
                PasswordEncoder passwords,
                AuthenticationManager authenticationManager,
                HttpSessionSecurityContextRepository contextRepository,
                LoginRateLimiter rateLimiter,
                AuditService audit,
                PasswordPolicyService passwordPolicy,
                ObjectProvider<FindByIndexNameSessionRepository<? extends Session>> sessionRepository,
                TwoFactorService twoFactor,
                Clock testClock) {
            return new AuthController(
                    users,
                    passwords,
                    authenticationManager,
                    contextRepository,
                    rateLimiter,
                    audit,
                    passwordPolicy,
                    sessionRepository.getIfAvailable(),
                    "none",
                    twoFactor,
                    testClock);
        }

        @Bean
        SessionLifecycleService sessionLifecycle(AtomicLong sessionExpiresAt) {
            var service = mock(SessionLifecycleService.class);
            when(service.status(any())).thenAnswer(inv -> new SessionLifecycleService.Status(sessionExpiresAt.get(), false, 0L));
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
                    return new RolePermissionService.Snapshot(UserRole.OWNER, 0L, Set.of("settings.security.view", "settings.security.edit"));
                }
                if ("admin".equals(p.getName())) {
                    return new RolePermissionService.Snapshot(UserRole.ADMIN, 0L, Set.of("settings.security.view"));
                }
                return new RolePermissionService.Snapshot(UserRole.MEMBER, 0L, Set.of());
            });
            return service;
        }

        @Bean
        Probe probe() {
            return new Probe();
        }
    }

    @RestController
    static class Probe {
        @GetMapping("/api/v1/ai/status")
        String protectedProbe() {
            return "ok";
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    Map<String, HumiteUser> userStore;
    @Autowired
    AtomicBoolean loginTwoFactorEnabled;
    @Autowired
    AtomicLong nowMillis;
    @Autowired
    AtomicLong sessionExpiresAt;
    @Autowired
    TwoFactorService twoFactor;
    @Autowired
    UserRepository users;
    @Autowired
    AuditService audit;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        nowMillis.set(Instant.parse("2026-11-25T12:00:00Z").toEpochMilli());
        sessionExpiresAt.set(Long.MAX_VALUE);
        loginTwoFactorEnabled.set(false);
        userStore.clear();
        userStore.put("bound", new HumiteUser(BOUND_ID, "bound", "Bound User", "hash:secret123", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en"));
        userStore.put("unbound", new HumiteUser(UNBOUND_ID, "unbound", "Unbound User", "hash:secret123", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en"));
        userStore.put("tempmfa", new HumiteUser(TEMP_ID, "tempmfa", "Temp MFA", "hash:temp123", UserRole.MEMBER, UserStatus.ACTIVE, true, null, null, "en"));
        userStore.put("owner", new HumiteUser(UUID.randomUUID(), "owner", "Owner", "hash:owner", UserRole.OWNER, UserStatus.ACTIVE, false, null, null, "en"));
        userStore.put("admin", new HumiteUser(UUID.randomUUID(), "admin", "Admin", "hash:admin", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, "en"));
        userStore.put("member", new HumiteUser(UUID.randomUUID(), "member", "Member", "hash:member", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en"));

        reset(twoFactor, audit);
        when(twoFactor.isLoginTwoFactorEnabled()).thenAnswer(inv -> loginTwoFactorEnabled.get());
        when(twoFactor.isBound(BOUND_ID)).thenReturn(true);
        when(twoFactor.isBound(TEMP_ID)).thenReturn(true);
        when(twoFactor.isBound(UNBOUND_ID)).thenReturn(false);

        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void loginTwoFactorPolicyEndpointsEnforceRbacCsrfConflictAndSuccess() throws Exception {
        when(twoFactor.loginPolicy()).thenReturn(new TwoFactorService.Policy(false, true, 0L));
        when(twoFactor.saveLoginPolicy(eq(true), eq(0L), any())).thenReturn(new TwoFactorService.Policy(true, true, 1L));
        when(twoFactor.saveLoginPolicy(eq(false), eq(null), any())).thenReturn(new TwoFactorService.Policy(false, true, 2L));
        when(twoFactor.saveLoginPolicy(eq(true), eq(99L), any()))
                .thenThrow(ApiException.localizedConflict("LOGIN_TWO_FACTOR_POLICY_CONFLICT", "error.login_two_factor.policy_conflict"));

        mvc.perform(get("/api/v1/users/login-two-factor-policy")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/users/login-two-factor-policy").with(user("bound").roles("MEMBER")))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/users/login-two-factor-policy").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.configured").value(true))
                .andExpect(jsonPath("$.revision").value(0));
        mvc.perform(get("/api/v1/users/login-two-factor-policy").with(user("owner").roles("OWNER")))
                .andExpect(status().isOk());

        mvc.perform(put("/api/v1/users/login-two-factor-policy")
                        .with(user("owner").roles("OWNER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true,\"revision\":0}"))
                .andExpect(status().isForbidden());

        for (String role : new String[] {"MEMBER", "ADMIN"}) {
            mvc.perform(put("/api/v1/users/login-two-factor-policy")
                            .with(user(role.toLowerCase()).roles(role))
                            .with(csrf())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"enabled\":true,\"revision\":0}"))
                    .andExpect(status().isForbidden());
        }

        mvc.perform(put("/api/v1/users/login-two-factor-policy")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true,\"revision\":99}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LOGIN_TWO_FACTOR_POLICY_CONFLICT"));

        mvc.perform(put("/api/v1/users/login-two-factor-policy")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true,\"revision\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(true))
                .andExpect(jsonPath("$.revision").value(1));

        mvc.perform(put("/api/v1/users/login-two-factor-policy")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.revision").value(2));
    }

    @Test
    void disabledPolicyPreservesDirectPasswordLoginBehavior() throws Exception {
        loginTwoFactorEnabled.set(false);
        var result = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("bound"))
                .andExpect(jsonPath("$.requiresTwoFactor").doesNotExist())
                .andReturn();
        HttpSession session = result.getRequest().getSession(false);
        assertThat(session).isNotNull();
        mvc.perform(get("/api/v1/auth/session").session((MockHttpSession) session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("bound"));
    }

    @Test
    void enabledPolicyIsolatesPendingSessionUntilTwoFactorVerifySucceeds() throws Exception {
        loginTwoFactorEnabled.set(true);
        var preSession = new MockHttpSession(null, "pre-login-session");

        var loginResult = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .session(preSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.requiresTwoFactor").value(true))
                .andExpect(jsonPath("$.bound").value(true))
                .andExpect(jsonPath("$.enrollmentRequired").value(false))
                .andReturn();

        assertThat(preSession.isInvalid()).isTrue();
        MockHttpSession pendingSession = (MockHttpSession) loginResult.getRequest().getSession(false);
        assertThat(pendingSession).isNotNull();
        assertThat(pendingSession.getId()).isNotEqualTo("pre-login-session");

        // Verify pending attribute is Java-serializable for Spring Session JDBC
        Object pendingAttr = pendingSession.getAttribute(AuthController.class.getName() + ".pendingTwoFactorLogin");
        assertThat(pendingAttr).isInstanceOf(Serializable.class);
        var bytes = new ByteArrayOutputStream();
        try (var out = new ObjectOutputStream(bytes)) {
            out.writeObject(pendingAttr);
        }
        try (var in = new ObjectInputStream(new ByteArrayInputStream(bytes.toByteArray()))) {
            assertThat(in.readObject()).isEqualTo(pendingAttr);
        }

        // Protected endpoints MUST remain 401 AUTH_REQUIRED while pending 2FA
        mvc.perform(get("/api/v1/auth/session").session(pendingSession))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        mvc.perform(get("/api/v1/ai/status").session(pendingSession))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        verify(audit, never()).recordLogin(any(), any(), eq("SUCCEEDED"), any());

        // CSRF required on /login/two-factor/verify
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .session(pendingSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isForbidden());

        // Already bound user cannot use /enrollment or /confirm
        mvc.perform(post("/api/v1/auth/login/two-factor/enrollment")
                        .with(csrf())
                        .session(pendingSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_ALREADY_BOUND"));

        // Verify succeeds -> rotates session, saves SecurityContext, does NOT grant Vault session attribute
        var verifyResult = mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(pendingSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.username").value("bound"))
                .andReturn();

        verify(twoFactor).verifyForLogin(BOUND_ID, "123456", false);
        assertThat(pendingSession.isInvalid()).isTrue();
        MockHttpSession authedSession = (MockHttpSession) verifyResult.getRequest().getSession(false);
        assertThat(authedSession).isNotNull();
        assertThat(authedSession.getAttribute("humite.vault.twoFactor")).isNull();

        mvc.perform(get("/api/v1/auth/session").session(authedSession))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("bound"));
        mvc.perform(get("/api/v1/ai/status").session(authedSession))
                .andExpect(status().isOk());
    }

    @Test
    void unboundUserCompletesInlineEnrollmentAndHonorsMustChangePassword() throws Exception {
        loginTwoFactorEnabled.set(true);
        UUID enrollmentId = UUID.randomUUID();
        when(twoFactor.beginForPendingLogin(any())).thenReturn(
                new TwoFactorService.Enrollment(enrollmentId.toString(), "JBSWY3DPEHPK3PXP", "otpauth://totp/Humite:unbound", 999999L));
        when(twoFactor.confirmForPendingLogin(eq(enrollmentId), eq("654321"), any()))
                .thenReturn(new TwoFactorService.Bound(List.of("AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD")));

        var loginResult = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"unbound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.requiresTwoFactor").value(true))
                .andExpect(jsonPath("$.bound").value(false))
                .andExpect(jsonPath("$.enrollmentRequired").value(true))
                .andReturn();
        MockHttpSession pending = (MockHttpSession) loginResult.getRequest().getSession(false);

        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(pending)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"654321\",\"recovery\":false}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_SETUP_REQUIRED"));

        mvc.perform(post("/api/v1/auth/login/two-factor/enrollment")
                        .with(csrf())
                        .session(pending)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.id").value(enrollmentId.toString()));

        var confirmResult = mvc.perform(post("/api/v1/auth/login/two-factor/confirm")
                        .with(csrf())
                        .session(pending)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"" + enrollmentId + "\",\"code\":\"654321\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.recoveryCodes[0]").value("AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD"))
                .andExpect(jsonPath("$.user.username").value("unbound"))
                .andReturn();
        MockHttpSession authed = (MockHttpSession) confirmResult.getRequest().getSession(false);
        assertThat(authed.getAttribute("humite.vault.twoFactor")).isNull();
        mvc.perform(get("/api/v1/auth/session").session(authed)).andExpect(status().isOk());

        // Temporary password user must change password AFTER completing 2FA step
        var tempLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"tempmfa\",\"password\":\"temp123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.requiresTwoFactor").value(true))
                .andReturn();
        MockHttpSession tempPending = (MockHttpSession) tempLogin.getRequest().getSession(false);
        var tempVerify = mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(tempPending)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"111111\",\"recovery\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mustChangePassword").value(true))
                .andExpect(jsonPath("$.canChangePasswordWithoutCurrent").value(true))
                .andReturn();
        MockHttpSession tempAuthed = (MockHttpSession) tempVerify.getRequest().getSession(false);

        mvc.perform(get("/api/v1/ai/status").session(tempAuthed))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("PASSWORD_CHANGE_REQUIRED"));
        mvc.perform(put("/api/v1/auth/password")
                        .with(csrf())
                        .session(tempAuthed)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"newPassword\":\"FreshStrong!123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mustChangePassword").value(false));
        mvc.perform(get("/api/v1/ai/status").session(tempAuthed))
                .andExpect(status().isOk());
    }

    @Test
    void pendingSessionRejectsMissingExpiredDisabledChangedCredentialsAndSupportsCancel() throws Exception {
        loginTwoFactorEnabled.set(true);

        // Missing pending session
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_LOGIN_REQUIRED"));

        // Expired pending session
        var expLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andReturn();
        MockHttpSession expSession = (MockHttpSession) expLogin.getRequest().getSession(false);
        nowMillis.addAndGet(600_001L);
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(expSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_LOGIN_EXPIRED"));
        assertThat(expSession.isInvalid()).isTrue();

        // Disabled mid-login
        var disLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andReturn();
        MockHttpSession disSession = (MockHttpSession) disLogin.getRequest().getSession(false);
        var currentBound = userStore.get("bound");
        userStore.put("bound", new HumiteUser(
                currentBound.id(), currentBound.username(), currentBound.displayName(), currentBound.passwordHash(),
                currentBound.role(), UserStatus.DISABLED, false, null, null, "en"));
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(disSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("AUTH_REQUIRED"));
        assertThat(disSession.isInvalid()).isTrue();

        // Password changed mid-login
        userStore.put("bound", currentBound);
        var pwdLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andReturn();
        MockHttpSession pwdSession = (MockHttpSession) pwdLogin.getRequest().getSession(false);
        userStore.put("bound", new HumiteUser(
                currentBound.id(), currentBound.username(), currentBound.displayName(), "hash:changed",
                currentBound.role(), UserStatus.ACTIVE, false, null, null, "en"));
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(pwdSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("LOGIN_CREDENTIAL_CHANGED"));
        assertThat(pwdSession.isInvalid()).isTrue();

        // Cancel clears pending session, and still returns 204 if session lifetime expired
        userStore.put("bound", currentBound);
        var cancelLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andReturn();
        MockHttpSession cancelSession = (MockHttpSession) cancelLogin.getRequest().getSession(false);
        mvc.perform(post("/api/v1/auth/login/two-factor/cancel")
                        .with(csrf())
                        .session(cancelSession))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));
        assertThat(cancelSession.isInvalid()).isTrue();
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(cancelSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_LOGIN_REQUIRED"));

        var lifetimeSession = new MockHttpSession();
        sessionExpiresAt.set(0L);
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(lifetimeSession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("SESSION_EXPIRED"));
        var lifetimeCancelSession = new MockHttpSession();
        mvc.perform(post("/api/v1/auth/login/two-factor/cancel")
                        .with(csrf())
                        .session(lifetimeCancelSession))
                .andExpect(status().isNoContent());
    }

    private static MockHttpSession copyPendingSession(MockHttpSession source) {
        MockHttpSession copy = new MockHttpSession(null, source.getId());
        copy.setAttribute(
                AuthController.class.getName() + ".pendingTwoFactorLogin",
                source.getAttribute(AuthController.class.getName() + ".pendingTwoFactorLogin"));
        return copy;
    }

    @Test
    void concurrentVerifyRequestsSharingSamePendingChallengeSerializeAndMintOnlyOneSession() throws Exception {
        loginTwoFactorEnabled.set(true);
        var loginResult = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession snapshotA = copyPendingSession((MockHttpSession) loginResult.getRequest().getSession(false));
        MockHttpSession snapshotB = copyPendingSession(snapshotA);

        var enteredVerify = new CountDownLatch(1);
        var releaseVerify = new CountDownLatch(1);
        var invocations = new AtomicInteger();
        doAnswer(inv -> {
            invocations.incrementAndGet();
            enteredVerify.countDown();
            assertThat(releaseVerify.await(5, TimeUnit.SECONDS)).isTrue();
            return null;
        }).when(twoFactor).verifyForLogin(eq(BOUND_ID), anyString(), eq(true));

        try (var pool = Executors.newFixedThreadPool(2)) {
            var first = pool.submit((Callable<Integer>) () -> mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                            .with(csrf())
                            .session(snapshotA)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"code\":\"AAAA1111BBBB2222CCCC3333DDDD4444\",\"recovery\":true}"))
                    .andReturn()
                    .getResponse()
                    .getStatus());

            assertThat(enteredVerify.await(5, TimeUnit.SECONDS)).isTrue();

            var second = pool.submit((Callable<org.springframework.test.web.servlet.MvcResult>) () ->
                    mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                                    .with(csrf())
                                    .session(snapshotB)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{\"code\":\"EEEE5555FFFF66660000777788889999\",\"recovery\":true}"))
                            .andReturn());

            Thread.sleep(60);
            releaseVerify.countDown();

            assertThat(first.get(5, TimeUnit.SECONDS)).isEqualTo(200);
            var secondRes = second.get(5, TimeUnit.SECONDS).getResponse();
            assertThat(secondRes.getStatus()).isEqualTo(401);
            assertThat(secondRes.getContentAsString()).contains("TWO_FACTOR_LOGIN_REQUIRED");
            assertThat(snapshotB.isInvalid()).isTrue();
        }
        assertThat(invocations.get()).isEqualTo(1);
        verify(twoFactor, times(1)).verifyForLogin(eq(BOUND_ID), anyString(), eq(true));
    }

    @Test
    void concurrentVerifyVsCancelAndConfirmVsCancelEnforceSingleUseChallenge() throws Exception {
        loginTwoFactorEnabled.set(true);

        // Case 1: verify holds lock and wins -> racing cancel must return 401 TWO_FACTOR_LOGIN_REQUIRED (not 204)
        var verifyLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession verifySnap = copyPendingSession((MockHttpSession) verifyLogin.getRequest().getSession(false));
        MockHttpSession cancelSnap = copyPendingSession(verifySnap);

        var enteredVerify = new CountDownLatch(1);
        var releaseVerify = new CountDownLatch(1);
        doAnswer(inv -> {
            enteredVerify.countDown();
            assertThat(releaseVerify.await(5, TimeUnit.SECONDS)).isTrue();
            return null;
        }).when(twoFactor).verifyForLogin(eq(BOUND_ID), eq("123456"), eq(false));

        try (var pool = Executors.newFixedThreadPool(2)) {
            var verifyFuture = pool.submit((Callable<Integer>) () -> mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                            .with(csrf())
                            .session(verifySnap)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"code\":\"123456\",\"recovery\":false}"))
                    .andReturn()
                    .getResponse()
                    .getStatus());

            assertThat(enteredVerify.await(5, TimeUnit.SECONDS)).isTrue();

            var cancelFuture = pool.submit((Callable<org.springframework.test.web.servlet.MvcResult>) () ->
                    mvc.perform(post("/api/v1/auth/login/two-factor/cancel")
                                    .with(csrf())
                                    .session(cancelSnap))
                            .andReturn());

            Thread.sleep(60);
            releaseVerify.countDown();

            assertThat(verifyFuture.get(5, TimeUnit.SECONDS)).isEqualTo(200);
            var cancelRes = cancelFuture.get(5, TimeUnit.SECONDS).getResponse();
            assertThat(cancelRes.getStatus()).isEqualTo(401);
            assertThat(cancelRes.getContentAsString()).contains("TWO_FACTOR_LOGIN_REQUIRED");
        }

        // Case 2: cancel completes first -> concurrent snapshot verify returns 401 without calling twoFactor
        reset(twoFactor);
        when(twoFactor.isLoginTwoFactorEnabled()).thenReturn(true);
        when(twoFactor.isBound(BOUND_ID)).thenReturn(true);
        var cancelFirstLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession cancelFirstSnap = copyPendingSession((MockHttpSession) cancelFirstLogin.getRequest().getSession(false));
        MockHttpSession staleVerifySnap = copyPendingSession(cancelFirstSnap);

        mvc.perform(post("/api/v1/auth/login/two-factor/cancel")
                        .with(csrf())
                        .session(cancelFirstSnap))
                .andExpect(status().isNoContent());
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(staleVerifySnap)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_LOGIN_REQUIRED"));
        verify(twoFactor, never()).verifyForLogin(any(), anyString(), any(Boolean.class));

        // Case 3: failed verify (400 TWO_FACTOR_INVALID) keeps challenge active for retry, and concurrent confirm serializes
        reset(twoFactor);
        when(twoFactor.isLoginTwoFactorEnabled()).thenReturn(true);
        when(twoFactor.isBound(BOUND_ID)).thenReturn(true);
        when(twoFactor.isBound(UNBOUND_ID)).thenReturn(false);

        var retryLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"bound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession retrySession = (MockHttpSession) retryLogin.getRequest().getSession(false);
        doAnswer(inv -> {
            throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.two_factor.code_invalid_or_used");
        }).when(twoFactor).verifyForLogin(BOUND_ID, "000000", false);
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(retrySession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"000000\",\"recovery\":false}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_INVALID"));
        doAnswer(inv -> null).when(twoFactor).verifyForLogin(BOUND_ID, "654321", false);
        mvc.perform(post("/api/v1/auth/login/two-factor/verify")
                        .with(csrf())
                        .session(retrySession)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"654321\",\"recovery\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.username").value("bound"));

        UUID enrollmentId = UUID.randomUUID();
        var unboundLogin = mvc.perform(post("/api/v1/auth/login")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"unbound\",\"password\":\"secret123\"}"))
                .andExpect(status().isOk())
                .andReturn();
        MockHttpSession confirmSnapA = copyPendingSession((MockHttpSession) unboundLogin.getRequest().getSession(false));
        MockHttpSession confirmSnapB = copyPendingSession(confirmSnapA);

        var enteredConfirm = new CountDownLatch(1);
        var releaseConfirm = new CountDownLatch(1);
        var confirmCalls = new AtomicInteger();
        doAnswer(inv -> {
            confirmCalls.incrementAndGet();
            enteredConfirm.countDown();
            assertThat(releaseConfirm.await(5, TimeUnit.SECONDS)).isTrue();
            return new TwoFactorService.Bound(List.of("AAAAAAAA-BBBBBBBB-CCCCCCCC-DDDDDDDD"));
        }).when(twoFactor).confirmForPendingLogin(eq(enrollmentId), eq("654321"), any());

        try (var pool = Executors.newFixedThreadPool(2)) {
            var c1 = pool.submit((Callable<Integer>) () -> mvc.perform(post("/api/v1/auth/login/two-factor/confirm")
                            .with(csrf())
                            .session(confirmSnapA)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"id\":\"" + enrollmentId + "\",\"code\":\"654321\"}"))
                    .andReturn()
                    .getResponse()
                    .getStatus());
            assertThat(enteredConfirm.await(5, TimeUnit.SECONDS)).isTrue();
            var c2 = pool.submit((Callable<org.springframework.test.web.servlet.MvcResult>) () ->
                    mvc.perform(post("/api/v1/auth/login/two-factor/confirm")
                                    .with(csrf())
                                    .session(confirmSnapB)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{\"id\":\"" + enrollmentId + "\",\"code\":\"654321\"}"))
                            .andReturn());
            Thread.sleep(60);
            releaseConfirm.countDown();
            assertThat(c1.get(5, TimeUnit.SECONDS)).isEqualTo(200);
            var c2Res = c2.get(5, TimeUnit.SECONDS).getResponse();
            assertThat(c2Res.getStatus()).isEqualTo(401);
            assertThat(c2Res.getContentAsString()).contains("TWO_FACTOR_LOGIN_REQUIRED");
        }
        assertThat(confirmCalls.get()).isEqualTo(1);
    }
}
