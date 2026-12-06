package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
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
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Properties;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Import;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.junit.jupiter.web.SpringJUnitWebConfig;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@SpringJUnitWebConfig(RolePermissionControllerI18nTest.Config.class)
@ActiveProfiles("api")
class RolePermissionControllerI18nTest {
    private static final Pattern CJK = Pattern.compile("[\\u4e00-\\u9fff]");
    private static final Set<String> M3_GROUP_KEYS = Set.of(
            "library", "reader", "knowledge", "virtualLibrary", "articles", "booklists", "notes", "vault",
            "settingsRoots", "settingsOperations", "settingsRecycle", "settingsUsers", "settingsSessions",
            "settingsLogs", "settingsSecurity", "settingsFonts", "settingsAi", "settingsSite", "settingsMail",
            "settingsUpdates", "roles");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, RolePermissionController.class, ApiExceptionHandler.class,
            HumiteMessages.class, RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        AtomicReference<String> storedGrants() {
            return new AtomicReference<>("{\"_permissionModelVersion\":4,\"grants\":{}}");
        }

        @Bean
        AtomicLong revision() {
            return new AtomicLong(1L);
        }

        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("owner")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "owner", "Owner", "hash", UserRole.OWNER, UserStatus.ACTIVE, false, null, null, null)));
            when(users.findByUsername("admin")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE, false, null, null, null)));
            return users;
        }

        @Bean
        RolePermissionService rolePermissionService(
                UserRepository users,
                HumiteMessages messages,
                AtomicReference<String> storedGrants,
                AtomicLong revision) {
            DSLContext dsl = mock(DSLContext.class);
            Record row = mock(Record.class);
            when(dsl.fetchOne("select revision, grants::text as grants from role_permission_policy where id = 1"))
                    .thenReturn(row);
            when(row.get("revision", Long.class)).thenAnswer(inv -> revision.get());
            when(row.get("grants", String.class)).thenAnswer(inv -> storedGrants.get());
            when(dsl.execute(
                    org.mockito.ArgumentMatchers.eq(
                            "update role_permission_policy set grants = ?::jsonb, revision = revision + 1, updated_by = ?, updated_at = now() where id = 1 and revision = ?"),
                    anyString(),
                    any(UUID.class),
                    any(Long.class)))
                    .thenAnswer(inv -> {
                        long expectedRev = inv.getArgument(3);
                        if (revision.get() != expectedRev) {
                            return 0;
                        }
                        storedGrants.set(inv.getArgument(1));
                        revision.incrementAndGet();
                        return 1;
                    });
            return new RolePermissionService(dsl, users, mock(AuditService.class), messages);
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
    }

    @Autowired
    WebApplicationContext context;
    @Autowired
    RolePermissionService service;
    @Autowired
    AtomicReference<String> storedGrants;
    @Autowired
    AtomicLong revision;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        storedGrants.set("{\"_permissionModelVersion\":4,\"grants\":{}}");
        revision.set(1L);
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterEach
    void cleanup() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void catalogJsonHasValidM3GroupKeysAndMatchingZhCnAndEnBundleEntries() throws Exception {
        var json = new ObjectMapper();
        List<RolePermissionService.Definition> raw;
        try (var stream = new ClassPathResource("role-permissions.json").getInputStream()) {
            raw = json.readValue(stream, new TypeReference<List<RolePermissionService.Definition>>() {});
        }
        assertThat(raw).hasSize(62);

        Properties zh = loadBundle("messages.properties");
        Properties en = loadBundle("messages_en.properties");

        var groupToKey = new HashMap<String, String>();
        var keyToGroup = new HashMap<String, String>();
        for (var def : raw) {
            assertThat(def.groupKey()).isNotBlank().isIn(M3_GROUP_KEYS);
            String prevKey = groupToKey.putIfAbsent(def.group(), def.groupKey());
            if (prevKey != null) {
                assertThat(def.groupKey()).isEqualTo(prevKey);
            }
            String prevGroup = keyToGroup.putIfAbsent(def.groupKey(), def.group());
            if (prevGroup != null) {
                assertThat(def.group()).isEqualTo(prevGroup);
            }
            String groupPropKey = "permission.group." + def.groupKey();
            String actionPropKey = "permission.action." + def.code();
            assertThat(zh.getProperty(groupPropKey)).isEqualTo(def.group());
            assertThat(en.getProperty(groupPropKey)).isNotBlank();
            assertThat(CJK.matcher(en.getProperty(groupPropKey)).find()).isFalse();
            assertThat(zh.getProperty(actionPropKey)).isEqualTo(def.label());
            assertThat(en.getProperty(actionPropKey)).isNotBlank();
            assertThat(CJK.matcher(en.getProperty(actionPropKey)).find()).isFalse();
        }
        assertThat(keyToGroup).hasSize(21);
    }

    @Test
    void serviceDefinitionsLocalizeGroupAndLabelInBothLocales() {
        var zhDefs = service.definitions(Locale.SIMPLIFIED_CHINESE);
        var enDefs = service.definitions(Locale.ENGLISH);
        assertThat(zhDefs).hasSize(62);
        assertThat(enDefs).hasSize(62);

        for (int i = 0; i < 62; i++) {
            var zh = zhDefs.get(i);
            var en = enDefs.get(i);
            assertThat(en.code()).isEqualTo(zh.code());
            assertThat(en.groupKey()).isEqualTo(zh.groupKey());
            assertThat(en.kind()).isEqualTo(zh.kind());
            assertThat(en.roles()).isEqualTo(zh.roles());
            assertThat(en.requires()).isEqualTo(zh.requires());
            assertThat(en.group()).doesNotStartWith("permission.group.");
            assertThat(en.label()).doesNotStartWith("permission.action.");
            assertThat(CJK.matcher(en.group()).find()).isFalse();
            assertThat(CJK.matcher(en.label()).find()).isFalse();
        }
        assertThat(enDefs.stream().filter(d -> d.code().equals("settings.metadata.view")).findFirst().orElseThrow().groupKey())
                .isEqualTo("settingsAi");
    }

    @Test
    void endpointsExposeLocalizedDefinitionsAndErrorsInChineseAndEnglish() throws Exception {
        mvc.perform(get("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(1))
                .andExpect(jsonPath("$.definitions.length()").value(62))
                .andExpect(jsonPath("$.definitions[0].code").value("library.view"))
                .andExpect(jsonPath("$.definitions[0].groupKey").value("library"))
                .andExpect(jsonPath("$.definitions[0].group").value("Library"))
                .andExpect(jsonPath("$.definitions[0].label").value("All books and book details"));

        mvc.perform(get("/api/v1/role-permissions/definitions")
                        .with(user("owner").roles("OWNER"))
                        .header("X-Humite-Locale", "zh-CN"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(62))
                .andExpect(jsonPath("$[0].groupKey").value("library"))
                .andExpect(jsonPath("$[0].group").value("藏书楼"))
                .andExpect(jsonPath("$[0].label").value("全部藏书与书籍详情"));

        mvc.perform(get("/api/v1/role-permissions/definitions")
                        .with(user("owner").roles("OWNER"))
                        .header("X-Humite-Locale", "en"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(62))
                .andExpect(jsonPath("$[13].code").value("virtual.view"))
                .andExpect(jsonPath("$[13].groupKey").value("virtualLibrary"))
                .andExpect(jsonPath("$[13].group").value("3D Library"));

        // PUT with {revision, grants} (without definitions field) must deserialize and return localized definitions
        String validPut = """
                {"revision":1,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view"],"GUEST":["library.view"]}}
                """;
        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPut))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(2))
                .andExpect(jsonPath("$.definitions[0].group").value("Library"));

        // Conflict error (stale revision 1)
        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPut))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ROLE_POLICY_CONFLICT"))
                .andExpect(jsonPath("$.detail").value("Permission configuration has been updated. Please reload before saving."));

        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "zh-CN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(validPut))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ROLE_POLICY_CONFLICT"))
                .andExpect(jsonPath("$.detail").value("权限配置已更新，请重新加载后再保存。"));

        // INVALID_ROLE_POLICY
        String invalidPolicy = """
                {"revision":2,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view"]}}
                """;
        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(invalidPolicy))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_ROLE_POLICY"))
                .andExpect(jsonPath("$.detail").value("Please provide complete permission grants for administrators, members, and guests."));

        // Uncapped grants allow ADMIN, MEMBER, and GUEST to be granted any valid catalog permission once prerequisites hold
        String uncappedPut = """
                {"revision":2,"grants":{"ADMIN":["library.view","roles.manage"],"MEMBER":["library.view","library.files"],"GUEST":["library.view","library.download"]}}
                """;
        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(uncappedPut))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(3));

        // PERMISSION_DEPENDENCY
        String dependencyViolation = """
                {"revision":3,"grants":{"ADMIN":["library.edit"],"MEMBER":["library.view"],"GUEST":["library.view"]}}
                """;
        mvc.perform(put("/api/v1/role-permissions")
                        .with(user("owner").roles("OWNER"))
                        .with(csrf())
                        .header("X-Humite-Locale", "en")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(dependencyViolation))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PERMISSION_DEPENDENCY"))
                .andExpect(jsonPath("$.detail").value("Please enable the required page access permission for this feature first."));
    }

    private static Properties loadBundle(String filename) throws Exception {
        var props = new Properties();
        try (var reader = new InputStreamReader(new ClassPathResource(filename).getInputStream(), StandardCharsets.UTF_8)) {
            props.load(reader);
        }
        return props;
    }
}
