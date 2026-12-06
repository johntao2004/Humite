package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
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
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.jooq.DSLContext;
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
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;

@SpringJUnitWebConfig(PasswordPolicyI18nTest.Config.class)
@ActiveProfiles("api")
class PasswordPolicyI18nTest {
    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, PasswordPolicyController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("admin")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, null)));
            return users;
        }

        @Bean
        PasswordPolicyService passwordPolicyService(UserRepository users, HumiteMessages messages) {
            return new PasswordPolicyService(mock(DSLContext.class), users, mock(AuditService.class), messages);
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
                if ("owner".equals(p.getName()) || "delegated".equals(p.getName())) {
                    return new RolePermissionService.Snapshot(UserRole.OWNER, 0L, Set.of("settings.security.edit"));
                }
                return new RolePermissionService.Snapshot(UserRole.ADMIN, 0L, Set.of("settings.security.view"));
            });
            return service;
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    PasswordPolicyService passwordPolicyService;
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
    void validateSingleAndMultiRuleViolationsInZhCnAndEn() {
        RequestContextHolder.resetRequestAttributes();
        var strict = new PasswordPolicyService.Policy(12, true, true, true, true);

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException singleZh = assertThrows(ApiException.class,
                () -> PasswordPolicyService.validate("Short1!", strict));
        assertThat(singleZh.code()).isEqualTo("PASSWORD_POLICY_VIOLATION");
        assertThat(singleZh.getMessage()).isEqualTo("密码需满足：长度需为 12–64 个字符。");

        ApiException multiZh = assertThrows(ApiException.class,
                () -> PasswordPolicyService.validate("   ", strict));
        assertThat(multiZh.getMessage()).isEqualTo(
                "密码需满足：长度需为 12–64 个字符；不能仅使用空白字符；包含大写字母 A–Z；包含小写字母 a–z；包含数字 0–9；包含英文标点或符号。");

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException singleEn = assertThrows(ApiException.class,
                () -> PasswordPolicyService.validate("Short1!", strict));
        assertThat(singleEn.code()).isEqualTo("PASSWORD_POLICY_VIOLATION");
        assertThat(singleEn.getMessage()).isEqualTo("Password requirements not met: 12–64 characters long.");

        ApiException multiEn = assertThrows(ApiException.class,
                () -> PasswordPolicyService.validate("   ", strict));
        assertThat(multiEn.getMessage()).isEqualTo(
                "Password requirements not met: 12–64 characters long; cannot be whitespace only; contains an uppercase letter A–Z; contains a lowercase letter a–z; contains a digit 0–9; contains an ASCII symbol or punctuation.");
    }

    @Test
    void saveOwnerRequiredIsLocalizedInZhCnAndEn() throws Exception {
        RequestContextHolder.resetRequestAttributes();
        var policy = new PasswordPolicyService.Policy(12, true, true, true, true);

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        ApiException enEx = assertThrows(ApiException.class,
                () -> passwordPolicyService.save("admin", policy));
        assertThat(enEx.code()).isEqualTo("OWNER_REQUIRED");
        assertThat(enEx.getMessage()).isEqualTo("Only the site owner can modify password requirements.");

        LocaleContextHolder.setLocale(Locale.SIMPLIFIED_CHINESE);
        ApiException zhEx = assertThrows(ApiException.class,
                () -> passwordPolicyService.save("admin", policy));
        assertThat(zhEx.code()).isEqualTo("OWNER_REQUIRED");
        assertThat(zhEx.getMessage()).isEqualTo("仅站点所有者可修改密码规则。");

        String body = "{\"minLength\":12,\"requireUppercase\":true,\"requireLowercase\":true,\"requireDigit\":true,\"requireSpecial\":true}";
        mvc.perform(put("/api/v1/users/password-policy")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Your current role does not have permission for this feature."));
    }
}
