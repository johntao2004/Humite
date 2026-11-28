package com.elexvx.humite.users;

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
import com.elexvx.humite.auth.MustChangePasswordFilter;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.auth.SecurityConfig;
import com.elexvx.humite.auth.SessionLifecycleService;
import com.elexvx.humite.auth.SessionLifetimeFilter;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.I18nConfig;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.common.SecurityProblemWriter;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.jooq.DSLContext;
import org.jooq.Record1;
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
import tools.jackson.databind.ObjectMapper;

@SpringJUnitWebConfig(SiteSettingsControllerI18nTest.Config.class)
@ActiveProfiles("api")
class SiteSettingsControllerI18nTest {
    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, SiteSettingsController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        AtomicReference<String> storedJson() {
            return new AtomicReference<>("""
                    {"name":"Humite","tagline":"电子图书馆","description":"说明","keywords":"书库",
                    "publicUrl":"","allowIndexing":false,"virtualLibraryEnabled":true,
                    "icpNumber":"","policeNumber":"","copyright":"","contactEmail":""}
                    """);
        }

        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE, false, null, null, null)));
            when(users.findByUsername("admin")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, "en")));
            return users;
        }

        @Bean
        @SuppressWarnings("unchecked")
        SiteSettingsService siteSettings(AtomicReference<String> storedJson, UserRepository users) {
            DSLContext db = mock(DSLContext.class);
            ObjectMapper json = new ObjectMapper();
            Record1<Object> record = mock(Record1.class);
            when(record.get(0, String.class)).thenAnswer(inv -> storedJson.get());
            when(db.fetchOne("select settings::text from site_settings where id=1")).thenReturn(record);
            when(db.execute(
                    org.mockito.ArgumentMatchers.eq("update site_settings set settings=?::jsonb,updated_at=now() where id=1"),
                    any(Object[].class)))
                    .thenAnswer(inv -> {
                        storedJson.set((String) inv.getArgument(1));
                        return 1;
                    });
            return new SiteSettingsService(db, json, users, mock(AuditService.class));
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
                    return new RolePermissionService.Snapshot(UserRole.OWNER, 0L, Set.of("settings.site.edit"));
                }
                return new RolePermissionService.Snapshot(UserRole.ADMIN, 0L, Set.of());
            });
            return service;
        }
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    AtomicReference<String> storedJson;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        storedJson.set("""
                {"name":"Humite","tagline":"电子图书馆","description":"说明","keywords":"书库",
                "publicUrl":"","allowIndexing":false,"virtualLibraryEnabled":true,
                "icpNumber":"","policeNumber":"","copyright":"","contactEmail":""}
                """);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void publicGetDefaultsLegacyRowToZhCnAndOwnerPutPersistsAndValidatesLanguage() throws Exception {
        mvc.perform(get("/api/v1/site-settings"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultLanguage").value("zh-CN"));

        String updateToEn = """
                {"name":"Humite","tagline":"Digital Library","description":"Desc","keywords":"books",
                "publicUrl":"","allowIndexing":false,"virtualLibraryEnabled":true,
                "icpNumber":"","policeNumber":"","copyright":"","contactEmail":"owner@example.com",
                "defaultLanguage":"en"}
                """;
        mvc.perform(put("/api/v1/site-settings")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateToEn))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultLanguage").value("en"));

        mvc.perform(get("/api/v1/site-settings"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.defaultLanguage").value("en"));

        String invalidLang = updateToEn.replace("\"en\"", "\"fr\"");
        mvc.perform(put("/api/v1/site-settings")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(invalidLang))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_SITE_LANGUAGE"))
                .andExpect(jsonPath("$.detail").value("Site default language must be Chinese (zh-CN) or English (en)."));

        mvc.perform(put("/api/v1/site-settings")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(invalidLang))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_SITE_LANGUAGE"))
                .andExpect(jsonPath("$.detail").value("全站默认语言仅支持中文（zh-CN）或英文（en）。"));

        mvc.perform(put("/api/v1/site-settings")
                        .with(user("admin").roles("ADMIN"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(updateToEn))
                .andExpect(status().isForbidden());
    }
}
