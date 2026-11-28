package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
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
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.Record1;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(RecoveryI18nTest.Config.class)
@ActiveProfiles("api")
class RecoveryI18nTest {
    private static final UUID OWNER_ID = UUID.fromString("00000000-0000-0000-0000-000000000001");
    private static final UUID EN_USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000002");
    private static final UUID ZH_USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000003");
    private static final UUID UNSET_USER_ID = UUID.fromString("00000000-0000-0000-0000-000000000004");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, RecoveryController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        AtomicReference<String> siteDefaultLang() {
            return new AtomicReference<>("zh-CN");
        }

        @Bean
        AtomicReference<Boolean> mailEnabled() {
            return new AtomicReference<>(true);
        }

        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            var owner = new HumiteUser(OWNER_ID, "owner", "Owner", "encoded", UserRole.OWNER, UserStatus.ACTIVE, false, null, null, null);
            var enUser = new HumiteUser(EN_USER_ID, "enuser", "EnUser", "encoded", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "en");
            var zhUser = new HumiteUser(ZH_USER_ID, "zhuser", "ZhUser", "encoded", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, "zh-CN");
            var unsetUser = new HumiteUser(UNSET_USER_ID, "unsetuser", "UnsetUser", "encoded", UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, null);

            when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
            when(users.findByUsername("enuser")).thenReturn(Optional.of(enUser));
            when(users.findByUsername("zhuser")).thenReturn(Optional.of(zhUser));
            when(users.findByUsername("unsetuser")).thenReturn(Optional.of(unsetUser));

            when(users.findById(OWNER_ID)).thenReturn(Optional.of(owner));
            when(users.findById(EN_USER_ID)).thenReturn(Optional.of(enUser));
            when(users.findById(ZH_USER_ID)).thenReturn(Optional.of(zhUser));
            when(users.findById(UNSET_USER_ID)).thenReturn(Optional.of(unsetUser));
            return users;
        }

        @Bean
        SiteSettingsService siteSettings(AtomicReference<String> siteDefaultLang) {
            var service = mock(SiteSettingsService.class);
            when(service.current()).thenAnswer(inv -> new SiteSettingsService.Settings(
                    "Humite", "", "", "", "", false, true, "", "", "", "", siteDefaultLang.get()));
            return service;
        }

        @Bean
        MailService mailService(AtomicReference<Boolean> mailEnabled) {
            var mail = mock(MailService.class);
            when(mail.settings()).thenAnswer(inv -> mailSettings(mailEnabled.get()));
            return mail;
        }

        @Bean
        PasswordEncoder passwordEncoder() {
            var encoder = mock(PasswordEncoder.class);
            when(encoder.matches(eq("valid-pass"), eq("encoded"))).thenReturn(true);
            when(encoder.matches(eq("wrong-pass"), eq("encoded"))).thenReturn(false);
            return encoder;
        }

        @Bean
        DSLContext dsl() {
            DSLContext db = mock(DSLContext.class);
            Record1<Object> enRec = mock(Record1.class);
            when(enRec.get(0, UUID.class)).thenReturn(EN_USER_ID);
            when(db.fetchOptional("select user_id from recovery_mailboxes where email=?", "en@example.com"))
                    .thenReturn(Optional.of(enRec));

            Record1<Object> zhRec = mock(Record1.class);
            when(zhRec.get(0, UUID.class)).thenReturn(ZH_USER_ID);
            when(db.fetchOptional("select user_id from recovery_mailboxes where email=?", "zh@example.com"))
                    .thenReturn(Optional.of(zhRec));

            Record1<Object> unsetRec = mock(Record1.class);
            when(unsetRec.get(0, UUID.class)).thenReturn(UNSET_USER_ID);
            when(db.fetchOptional("select user_id from recovery_mailboxes where email=?", "unset@example.com"))
                    .thenReturn(Optional.of(unsetRec));

            when(db.fetchOptional(eq("select user_id from recovery_tokens where token_hash=?"), anyString()))
                    .thenReturn(Optional.empty());
            return db;
        }

        @Bean
        RecoveryService recoveryService(
                DSLContext db,
                UserRepository users,
                PasswordEncoder passwords,
                MailService mail,
                HumiteMessages messages,
                SiteSettingsService siteSettings) {
            return new RecoveryService(
                    db,
                    users,
                    passwords,
                    mail,
                    mock(AuditService.class),
                    mock(PasswordPolicyService.class),
                    messages,
                    siteSettings);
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
        RolePermissionService permissions() {
            var service = mock(RolePermissionService.class);
            when(service.snapshot(any())).thenAnswer(inv -> {
                java.security.Principal p = inv.getArgument(0);
                if ("owner".equals(p.getName())) {
                    return new RolePermissionService.Snapshot(UserRole.OWNER, 0L, Set.of("settings.mail.edit"));
                }
                return new RolePermissionService.Snapshot(UserRole.MEMBER, 0L, Set.of());
            });
            return service;
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    MailService mailService;
    @Autowired
    RecoveryService recoveryService;
    @Autowired
    UserRepository users;
    @Autowired
    DSLContext db;
    @Autowired
    PasswordEncoder passwordEncoder;
    @Autowired
    HumiteMessages messages;
    @Autowired
    AtomicReference<String> siteDefaultLang;
    @Autowired
    AtomicReference<Boolean> mailEnabled;

    MockMvc mvc;

    private static MailService.Settings mailSettings(boolean enabled) {
        return new MailService.Settings(
                enabled, "smtp.example.com", 587, "TLS", "", "", "bot@example.com", "https://humite.example.com", false);
    }

    @BeforeEach
    void setup() {
        siteDefaultLang.set("zh-CN");
        mailEnabled.set(true);
        reset(mailService);
        when(mailService.settings()).thenAnswer(inv -> mailSettings(mailEnabled.get()));
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void cleanup() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void testEmailEndpointUsesActiveRequestLocale() throws Exception {
        mvc.perform(post("/api/v1/mail/test")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"qa@example.com\"}"))
                .andExpect(status().isOk());
        verify(mailService).send(
                "qa@example.com",
                "Humite Test Email",
                "Mail service connected successfully. You can use this service to send email verification and password reset links.");

        mvc.perform(post("/api/v1/mail/test")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"qa@example.com\"}"))
                .andExpect(status().isOk());
        verify(mailService).send(
                "qa@example.com",
                "Humite 测试邮件",
                "邮件服务已连接成功。你可以使用此服务发送邮箱验证和密码重置链接。");
    }

    @Test
    void recoveryEmailsFollowFourTierLocalePrecedence() throws Exception {
        // Tier 1: target user.preferredLanguage="en" overrides Accept-Language: zh-CN and site default zh-CN
        mvc.perform(post("/api/v1/auth/recovery/request")
                        .with(csrf())
                        .header("Accept-Language", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"en@example.com\"}"))
                .andExpect(status().isOk());
        var enSubject = ArgumentCaptor.forClass(String.class);
        var enBody = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("en@example.com"), enSubject.capture(), enBody.capture());
        assertThat(enSubject.getValue()).isEqualTo("Reset Your Humite Password");
        assertThat(enBody.getValue()).contains("https://humite.example.com/recover#reset=");
        assertThat(enBody.getValue()).contains("Please open the following link within 30 minutes:");

        // Tier 1: target user.preferredLanguage="zh-CN" overrides X-Humite-Locale: en and site default en
        siteDefaultLang.set("en");
        mvc.perform(post("/api/v1/auth/recovery/request")
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"zh@example.com\"}"))
                .andExpect(status().isOk());
        var zhSubject = ArgumentCaptor.forClass(String.class);
        var zhBody = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("zh@example.com"), zhSubject.capture(), zhBody.capture());
        assertThat(zhSubject.getValue()).isEqualTo("重置 Humite 密码");
        assertThat(zhBody.getValue()).contains("请在 30 分钟内打开以下链接：");

        // Tier 2: user.preferredLanguage=null -> falls back to active request locale (Accept-Language: en-US) even if site default is zh-CN
        siteDefaultLang.set("zh-CN");
        mvc.perform(post("/api/v1/auth/recovery/request")
                        .with(csrf())
                        .header("Accept-Language", "en-US")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"unset@example.com\"}"))
                .andExpect(status().isOk());
        var reqSubject = ArgumentCaptor.forClass(String.class);
        var reqBody = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("unset@example.com"), reqSubject.capture(), reqBody.capture());
        assertThat(reqSubject.getValue()).isEqualTo("Reset Your Humite Password");
        assertThat(reqBody.getValue()).contains("https://humite.example.com/recover#reset=");

        // BIND email uses target user.preferredLanguage="en"
        reset(mailService);
        when(mailService.settings()).thenReturn(mailSettings(true));
        mvc.perform(post("/api/v1/auth/recovery-email")
                        .with(user("enuser").roles("MEMBER"))
                        .with(csrf())
                        .header("Accept-Language", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"bind@example.com\",\"password\":\"valid-pass\"}"))
                .andExpect(status().isOk());
        var bindSubject = ArgumentCaptor.forClass(String.class);
        var bindBody = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("bind@example.com"), bindSubject.capture(), bindBody.capture());
        assertThat(bindSubject.getValue()).isEqualTo("Verify Your Humite Recovery Email");
        assertThat(bindBody.getValue()).contains("https://humite.example.com/recover#bind=");

        // Tier 3 & 4 without HTTP request context (and unsupported LocaleContextHolder=FRENCH)
        LocaleContextHolder.setLocale(Locale.FRENCH);
        reset(mailService);
        when(mailService.settings()).thenReturn(mailSettings(true));
        siteDefaultLang.set("en");
        recoveryService.request("unset@example.com");
        var siteEnSubject = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("unset@example.com"), siteEnSubject.capture(), anyString());
        assertThat(siteEnSubject.getValue()).isEqualTo("Reset Your Humite Password");

        // Tier 4 fallback to zh-CN when siteSettings throws or is null
        SiteSettingsService failingSiteSettings = mock(SiteSettingsService.class);
        when(failingSiteSettings.current()).thenThrow(new RuntimeException("db unavailable"));
        var noSiteService = new RecoveryService(
                db, users, passwordEncoder, mailService, mock(AuditService.class),
                mock(PasswordPolicyService.class), messages, failingSiteSettings);
        reset(mailService);
        when(mailService.settings()).thenReturn(mailSettings(true));
        noSiteService.request("unset@example.com");
        var fallbackSubject = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("unset@example.com"), fallbackSubject.capture(), anyString());
        assertThat(fallbackSubject.getValue()).isEqualTo("重置 Humite 密码");
    }

    @Test
    void recoveryExceptionsAreLocalizedInChineseAndEnglish() throws Exception {
        // CURRENT_PASSWORD_INVALID
        mvc.perform(post("/api/v1/auth/recovery-email")
                        .with(user("unsetuser").roles("MEMBER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"bind@example.com\",\"password\":\"wrong-pass\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("CURRENT_PASSWORD_INVALID"))
                .andExpect(jsonPath("$.detail").value("The current password is incorrect."));

        mvc.perform(post("/api/v1/auth/recovery-email")
                        .with(user("unsetuser").roles("MEMBER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"bind@example.com\",\"password\":\"wrong-pass\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("CURRENT_PASSWORD_INVALID"))
                .andExpect(jsonPath("$.detail").value("当前密码不正确。"));

        // MAIL_DISABLED
        mailEnabled.set(false);
        mvc.perform(post("/api/v1/auth/recovery/request")
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"unset@example.com\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("MAIL_DISABLED"))
                .andExpect(jsonPath("$.detail").value("Mail service has not been enabled by the site owner."));

        // RECOVERY_LINK_INVALID
        String validToken = Base64.getUrlEncoder().withoutPadding().encodeToString(new byte[32]);
        mvc.perform(post("/api/v1/auth/recovery/verify")
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + validToken + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("RECOVERY_LINK_INVALID"))
                .andExpect(jsonPath("$.detail").value("This link is invalid or has expired. Please request a new one."));

        mvc.perform(post("/api/v1/auth/recovery/verify")
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + validToken + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("RECOVERY_LINK_INVALID"))
                .andExpect(jsonPath("$.detail").value("链接无效或已过期，请重新申请。"));

        // EMAIL_UNAVAILABLE via consume BIND branch
        String digest = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                .digest(validToken.getBytes(StandardCharsets.UTF_8)));
        Record candidate = mock(Record.class);
        when(candidate.get(0, UUID.class)).thenReturn(UNSET_USER_ID);
        when(db.fetchOptional("select user_id from recovery_tokens where token_hash=?", digest))
                .thenReturn(Optional.of(candidate));

        Record tokenRow = mock(Record.class);
        when(tokenRow.get("password_hash", String.class)).thenReturn("encoded");
        when(tokenRow.get("email", String.class)).thenReturn("taken@example.com");
        when(db.fetchOptional("delete from recovery_tokens where token_hash=? and purpose=? and expires_at>now() returning *", digest, "BIND"))
                .thenReturn(Optional.of(tokenRow));

        Record existingMailbox = mock(Record.class);
        when(db.fetchOptional("select 1 from recovery_mailboxes where email=? and user_id<>?", "taken@example.com", UNSET_USER_ID))
                .thenReturn(Optional.of(existingMailbox));

        mvc.perform(post("/api/v1/auth/recovery/verify")
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"token\":\"" + validToken + "\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("EMAIL_UNAVAILABLE"))
                .andExpect(jsonPath("$.detail").value("This email address cannot be bound. Please use another email address."));

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException ex = assertThrows(ApiException.class, () -> recoveryService.consume(validToken, "BIND", null));
        assertThat(ex.code()).isEqualTo("EMAIL_UNAVAILABLE");
        assertThat(ex.getMessage()).isEqualTo("此邮箱无法绑定，请使用其他邮箱。");
    }

    @Test
    void authenticatedCallerPreferredLanguageDoesNotLeakToTargetRecoveryEmail() throws Exception {
        // 1. Live MockMvc: authenticated caller zhuser (preferredLanguage="zh-CN") posts recovery request
        // with X-Humite-Locale: en targeting unsetuser (preferredLanguage=null).
        siteDefaultLang.set("zh-CN");
        mvc.perform(post("/api/v1/auth/recovery/request")
                        .with(user("zhuser").roles("MEMBER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"unset@example.com\"}"))
                .andExpect(status().isOk());
        var subject = ArgumentCaptor.forClass(String.class);
        var body = ArgumentCaptor.forClass(String.class);
        verify(mailService).send(eq("unset@example.com"), subject.capture(), body.capture());
        assertThat(subject.getValue()).isEqualTo("Reset Your Humite Password");
        assertThat(body.getValue()).contains("Please open the following link within 30 minutes:");

        // 2. Direct resolveEmailLocale unit check with HumiteLocaleFilter bound to zh-CN while request header is en
        var req = new MockHttpServletRequest("POST", "/api/v1/auth/recovery/request");
        req.addHeader("X-Humite-Locale", "en");
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(req));
        Locale prev = HumiteLocaleFilter.bindLocale(Locale.SIMPLIFIED_CHINESE);
        try {
            HumiteUser target = users.findById(UNSET_USER_ID).orElseThrow();
            assertThat(recoveryService.resolveEmailLocale(target)).isEqualTo(Locale.ENGLISH);
        } finally {
            HumiteLocaleFilter.restoreLocale(prev);
            RequestContextHolder.resetRequestAttributes();
        }
    }
}
