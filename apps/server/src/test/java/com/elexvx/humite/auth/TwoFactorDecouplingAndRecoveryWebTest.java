package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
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
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import com.elexvx.humite.vault.VaultAccessConfiguration;
import java.security.Principal;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.jooq.DSLContext;
import org.jooq.Record1;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(TwoFactorDecouplingAndRecoveryWebTest.Config.class)
@ActiveProfiles("api")
class TwoFactorDecouplingAndRecoveryWebTest {
    private static final UUID MEMBER_ID = UUID.fromString("00000000-0000-0000-0000-000000000011");
    private static final UUID DISABLED_ID = UUID.fromString("00000000-0000-0000-0000-000000000012");
    private static final UUID OTHER_ID = UUID.fromString("00000000-0000-0000-0000-000000000013");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({
            I18nConfig.class,
            SecurityConfig.class,
            TwoFactorController.class,
            RecoveryController.class,
            VaultAccessConfiguration.class,
            ApiExceptionHandler.class,
            HumiteMessages.class,
            RequestLocaleResolver.class,
            HumiteLocaleFilter.class,
            SecurityProblemWriter.class
    })
    static class Config {
        @Bean
        AtomicLong userCount() {
            return new AtomicLong(1L);
        }

        @Bean
        AtomicBoolean mailEnabled() {
            return new AtomicBoolean(false);
        }

        @Bean
        AtomicBoolean cryptoConfigured() {
            return new AtomicBoolean(true);
        }

        @Bean
        AtomicBoolean memberHasEmail() {
            return new AtomicBoolean(false);
        }

        @Bean
        UserRepository users(AtomicLong userCount) {
            var users = mock(UserRepository.class);
            when(users.count()).thenAnswer(inv -> userCount.get());
            var member = new HumiteUser(MEMBER_ID, "member", "Member", "encoded-old", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en");
            var disabled = new HumiteUser(DISABLED_ID, "disabled", "Disabled", "encoded-old", UserRole.MEMBER, UserStatus.DISABLED, false, null, null, "en");
            var other = new HumiteUser(OTHER_ID, "other", "Other", "encoded-old", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en");
            when(users.findByUsername("member")).thenReturn(Optional.of(member));
            when(users.findByUsername("disabled")).thenReturn(Optional.of(disabled));
            when(users.findByUsername("other")).thenReturn(Optional.of(other));
            when(users.findById(MEMBER_ID)).thenReturn(Optional.of(member));
            when(users.findById(DISABLED_ID)).thenReturn(Optional.of(disabled));
            when(users.findById(OTHER_ID)).thenReturn(Optional.of(other));
            return users;
        }

        @Bean
        RolePermissionService permissions() {
            var service = mock(RolePermissionService.class);
            when(service.actor(any())).thenAnswer(inv -> {
                Principal p = inv.getArgument(0);
                return new HumiteUser(MEMBER_ID, p.getName(), "Member", "encoded-old", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null);
            });
            when(service.snapshot(any())).thenReturn(new RolePermissionService.Snapshot(UserRole.MEMBER, 0L, Set.of()));
            return service;
        }

        @Bean
        TwoFactorService twoFactorService() {
            return mock(TwoFactorService.class);
        }

        @Bean
        TwoFactorCrypto twoFactorCrypto(AtomicBoolean cryptoConfigured) {
            var crypto = mock(TwoFactorCrypto.class);
            when(crypto.configured()).thenAnswer(inv -> cryptoConfigured.get());
            return crypto;
        }

        @Bean
        MailService mailService(AtomicBoolean mailEnabled) {
            var mail = mock(MailService.class);
            when(mail.settings()).thenAnswer(inv -> new MailService.Settings(
                    mailEnabled.get(), "smtp.example.com", 587, "TLS", "", "", "bot@example.com", "https://humite.example.com", false));
            return mail;
        }

        @Bean
        DSLContext dsl(AtomicBoolean memberHasEmail) {
            var db = mock(DSLContext.class);
            @SuppressWarnings("unchecked")
            Record1<Object> emailRow = mock(Record1.class);
            when(emailRow.get(0, String.class)).thenReturn("member@example.com");
            when(db.fetchOptional("select email from recovery_mailboxes where user_id=?", MEMBER_ID))
                    .thenAnswer(inv -> memberHasEmail.get() ? Optional.of(emailRow) : Optional.empty());
            when(db.fetchOptional("select email from recovery_mailboxes where user_id=?", OTHER_ID))
                    .thenReturn(Optional.empty());
            return db;
        }

        @Bean
        PasswordEncoder passwordEncoder() {
            var encoder = mock(PasswordEncoder.class);
            when(encoder.encode(anyString())).thenAnswer(inv -> "encoded:" + inv.getArgument(0));
            return encoder;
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
        SiteSettingsService siteSettingsService() {
            return mock(SiteSettingsService.class);
        }

        @Bean
        RecoveryService recoveryService(
                DSLContext db,
                UserRepository users,
                PasswordEncoder passwords,
                MailService mail,
                AuditService audit,
                PasswordPolicyService passwordPolicy,
                HumiteMessages messages,
                SiteSettingsService siteSettings,
                TwoFactorService twoFactor,
                TwoFactorCrypto twoFactorCrypto) {
            return new RecoveryService(
                    db, users, passwords, mail, audit, passwordPolicy, messages, siteSettings, twoFactor, twoFactorCrypto);
        }

        @Bean
        LoginRateLimiter limiter() {
            return new LoginRateLimiter();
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
        VaultProbe vaultProbe() {
            return new VaultProbe();
        }
    }

    @RestController
    static class VaultProbe {
        @PostMapping("/api/v1/vault/key/open")
        String open() {
            return "opened";
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    TwoFactorService twoFactor;
    @Autowired
    UserRepository users;
    @Autowired
    PasswordPolicyService passwordPolicy;
    @Autowired
    AuditService audit;
    @Autowired
    DSLContext db;
    @Autowired
    AtomicLong userCount;
    @Autowired
    AtomicBoolean mailEnabled;
    @Autowired
    AtomicBoolean cryptoConfigured;
    @Autowired
    AtomicBoolean memberHasEmail;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        userCount.set(1L);
        mailEnabled.set(false);
        cryptoConfigured.set(true);
        memberHasEmail.set(false);
        reset(twoFactor, passwordPolicy, audit);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void memberWithoutVaultUseCanManagePersonalTwoFactorWhileVaultEndpointsRemainBlocked() throws Exception {
        UUID enrollmentId = UUID.randomUUID();
        when(twoFactor.status(any(), any())).thenReturn(new TwoFactorService.Status(false, true, false, false, 0L, false));
        when(twoFactor.begin(eq("password"), any())).thenReturn(
                new TwoFactorService.Enrollment(enrollmentId.toString(), "JBSWY3DPEHPK3PXP", "otpauth://totp/Humite:member", 999999L));
        when(twoFactor.confirm(eq(enrollmentId), eq("123456"), any(), any())).thenReturn(
                new TwoFactorService.Bound(List.of("11111111-22222222-33333333-44444444")));
        when(twoFactor.verify(eq("123456"), eq(false), any(), any()))
                .thenThrow(ApiException.localizedForbidden("PERMISSION_DENIED", "error.security.permission_denied"));
        doAnswer(inv -> {
            throw ApiException.localizedForbidden("PERMISSION_DENIED", "error.security.permission_denied");
        }).when(twoFactor).requireVaultAccess(any(), any());

        var session = new MockHttpSession();
        mvc.perform(get("/api/v1/auth/two-factor/status").with(user("member").roles("MEMBER")).session(session))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.configured").value(true))
                .andExpect(jsonPath("$.loginTwoFactorEnabled").value(false));

        mvc.perform(post("/api/v1/auth/two-factor/enrollment")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"password\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.id").value(enrollmentId.toString()));

        mvc.perform(post("/api/v1/auth/two-factor/confirm")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"id\":\"" + enrollmentId + "\",\"code\":\"123456\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.recoveryCodes[0]").value("11111111-22222222-33333333-44444444"));

        mvc.perform(post("/api/v1/auth/two-factor/reset")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"password\":\"password\",\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Cache-Control", "no-store"));

        mvc.perform(post("/api/v1/auth/two-factor/verify")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"123456\",\"recovery\":false}"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));

        mvc.perform(post("/api/v1/vault/key/open")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .session(session))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("PERMISSION_DENIED"));
    }

    @Test
    void recoveryOptionsArePublicAndRespectInitializationAndConfigState() throws Exception {
        mvc.perform(get("/api/v1/auth/recovery/options"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mailEnabled").value(false))
                .andExpect(jsonPath("$.twoFactorConfigured").value(true));

        mailEnabled.set(true);
        cryptoConfigured.set(false);
        mvc.perform(get("/api/v1/auth/recovery/options"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mailEnabled").value(true))
                .andExpect(jsonPath("$.twoFactorConfigured").value(false));

        userCount.set(0L);
        mvc.perform(get("/api/v1/auth/recovery/options"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("SETUP_REQUIRED"));
    }

    @Test
    void twoFactorPasswordResetEnforcesCsrfAntiEnumerationPolicyAndSuccessPath() throws Exception {
        String body = "{\"username\":\"member\",\"code\":\"123456\",\"recovery\":false,\"newPassword\":\"NewStrong!123\"}";
        // CSRF required
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden());

        // Unconfigured key -> 409 TWO_FACTOR_UNCONFIGURED
        cryptoConfigured.set(false);
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_UNCONFIGURED"));
        cryptoConfigured.set(true);

        // Anti-enumeration: unknown user, disabled user, and mailEnabled + bound email return identical 400 TWO_FACTOR_INVALID
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.1");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"ghost\",\"code\":\"123456\",\"recovery\":false,\"newPassword\":\"NewStrong!123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_INVALID"))
                .andExpect(jsonPath("$.detail").value("Invalid username or verification code, or this account is not eligible for two-factor password reset."));

        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.2");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"disabled\",\"code\":\"123456\",\"recovery\":false,\"newPassword\":\"NewStrong!123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_INVALID"))
                .andExpect(jsonPath("$.detail").value("用户名或验证码无效，或当前账户无法使用双因素认证重置密码。"));

        mailEnabled.set(true);
        memberHasEmail.set(true);
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.3");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_INVALID"));

        // Eligible when mailEnabled=true but user has NO recovery email
        memberHasEmail.set(false);
        doAnswer(inv -> {
            Runnable after = inv.getArgument(3);
            if (after != null) {
                after.run();
            }
            return null;
        }).when(twoFactor).verifyForPasswordReset(eq(MEMBER_ID), eq("123456"), eq(false), any());

        // Weak password fails with PASSWORD_POLICY_VIOLATION and does not update password or reset ipKey
        doAnswer(inv -> {
            throw ApiException.localizedBadRequest("PASSWORD_POLICY_VIOLATION", "error.password_policy.violation", "too weak");
        }).when(passwordPolicy).validate("weak");
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.4");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"member\",\"code\":\"123456\",\"recovery\":false,\"newPassword\":\"weak\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PASSWORD_POLICY_VIOLATION"));
        verify(users, never()).updatePassword(any(), any());

        // Successful reset updates password, revokes sessions, deletes recovery_tokens, audits PASSWORD_RESET
        mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .with(req -> {
                            req.setRemoteAddr("198.51.100.4");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isNoContent());
        verify(users).updatePassword(MEMBER_ID, "encoded:NewStrong!123");
        verify(users).revokeSessions(MEMBER_ID);
        verify(db).execute("delete from recovery_tokens where user_id=?", MEMBER_ID);
        verify(audit).record(MEMBER_ID, "PASSWORD_RESET", "USER", MEMBER_ID.toString(), null, null, null, null, "SUCCEEDED", "{}");
    }

    @Test
    void twoFactorResetIpRateLimitIsNotClearedByAnotherUsersSuccess() throws Exception {
        doAnswer(inv -> {
            Runnable after = inv.getArgument(3);
            if (after != null) {
                after.run();
            }
            return null;
        }).when(twoFactor).verifyForPasswordReset(eq(OTHER_ID), eq("654321"), eq(false), any());

        for (int i = 0; i < 8; i++) {
            mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                            .with(csrf())
                            .with(req -> {
                                req.setRemoteAddr("203.0.113.77");
                                return req;
                            })
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"username\":\"unknown" + i + "\",\"code\":\"000000\",\"recovery\":false,\"newPassword\":\"Strong!1234\"}"))
                    .andExpect(status().isBadRequest())
                    .andExpect(jsonPath("$.code").value("TWO_FACTOR_INVALID"));
        }

        // 9th attempt from same IP (even for another valid user) is blocked by IP rate limiter
        var blocked = mvc.perform(post("/api/v1/auth/recovery/two-factor/reset")
                        .with(csrf())
                        .with(req -> {
                            req.setRemoteAddr("203.0.113.77");
                            return req;
                        })
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"username\":\"other\",\"code\":\"654321\",\"recovery\":false,\"newPassword\":\"Strong!1234\"}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("TWO_FACTOR_RATE_LIMITED"))
                .andReturn();
        assertThat(blocked.getResponse().getStatus()).isEqualTo(429);
    }
}
