package com.elexvx.humite.ingestion.upload;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.MustChangePasswordFilter;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.auth.SecurityConfig;
import com.elexvx.humite.auth.SessionLifetimeFilter;
import com.elexvx.humite.common.ApiExceptionHandler;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.I18nConfig;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.filemanagement.ContentStorageService;
import com.elexvx.humite.ingestion.LibraryRoot;
import com.elexvx.humite.ingestion.LibraryRootCapabilityService;
import com.elexvx.humite.ingestion.LibraryRootController;
import com.elexvx.humite.ingestion.LibraryRootRegistrationService;
import com.elexvx.humite.ingestion.LibraryRootRepository;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import java.time.OffsetDateTime;
import java.util.List;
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

@SpringJUnitWebConfig(MemberUploadAuthorizationTest.Config.class)
@ActiveProfiles("api")
class MemberUploadAuthorizationTest {
    private static final String HASH = "sha256:" + "a".repeat(64);
    private static final UUID ROOT_ID = UUID.fromString("00000000-0000-0000-0000-000000000777");

    @Configuration
    @EnableWebSecurity
    @EnableWebMvc
    @Import({I18nConfig.class, SecurityConfig.class, LibraryRootController.class, BookUploadController.class,
            UploadPrecheckController.class, ApiExceptionHandler.class, HumiteMessages.class,
            RequestLocaleResolver.class, HumiteLocaleFilter.class, SecurityProblemWriter.class})
    static class Config {
        @Bean
        AtomicReference<String> storedGrants() {
            return new AtomicReference<>("{\"_permissionModelVersion\":6,\"grants\":{}}");
        }

        @Bean
        UserRepository users() {
            var users = mock(UserRepository.class);
            when(users.count()).thenReturn(1L);
            when(users.findByUsername("admin")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "admin", "Admin", "hash", UserRole.ADMIN, UserStatus.ACTIVE,
                    false, null, null, "zh-CN")));
            when(users.findByUsername("member")).thenReturn(Optional.of(new HumiteUser(
                    UUID.randomUUID(), "member", "Member", "hash", UserRole.MEMBER, UserStatus.ACTIVE,
                    false, null, null, "zh-CN")));
            return users;
        }

        @Bean
        RolePermissionService rolePermissionService(
                UserRepository users,
                AtomicReference<String> storedGrants) {
            DSLContext dsl = mock(DSLContext.class);
            Record row = mock(Record.class);
            when(dsl.fetchOne("select revision, grants::text as grants from role_permission_policy where id = 1"))
                    .thenReturn(row);
            when(row.get("revision", Long.class)).thenReturn(1L);
            when(row.get("grants", String.class)).thenAnswer(inv -> storedGrants.get());
            return new RolePermissionService(dsl, users, mock(AuditService.class));
        }

        @Bean
        LibraryRootRepository libraryRootRepository() {
            var repo = mock(LibraryRootRepository.class);
            when(repo.findAll()).thenReturn(List.of(new LibraryRoot(
                    ROOT_ID, "主书库", "/srv/library", "/srv/library",
                    LibraryRoot.RootStatus.ONLINE, true, true, true, true, 10_000_000L,
                    OffsetDateTime.now(), null)));
            return repo;
        }

        @Bean
        LibraryRootRegistrationService libraryRootRegistrationService() {
            return new LibraryRootRegistrationService();
        }

        @Bean
        LibraryRootCapabilityService libraryRootCapabilityService() {
            return mock(LibraryRootCapabilityService.class);
        }

        @Bean
        ContentStorageService contentStorageService() {
            return mock(ContentStorageService.class);
        }

        @Bean
        BookUploadService bookUploadService() {
            var service = mock(BookUploadService.class);
            when(service.list(any())).thenReturn(List.of());
            return service;
        }

        @Bean
        UploadPrecheckService uploadPrecheckService() {
            var service = mock(UploadPrecheckService.class);
            when(service.check(any(), any(Long.class), any())).thenReturn(UploadPrecheckService.Match.NONE);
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
        com.elexvx.humite.auth.SessionLifecycleService sessionLifecycle() {
            var service = mock(com.elexvx.humite.auth.SessionLifecycleService.class);
            when(service.status(any())).thenReturn(new com.elexvx.humite.auth.SessionLifecycleService.Status(
                    Long.MAX_VALUE, false, 0L));
            return service;
        }

        @Bean
        SessionLifetimeFilter sessionLifetimeFilter(
                com.elexvx.humite.auth.SessionLifecycleService service,
                SecurityProblemWriter writer) {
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
    AtomicReference<String> storedGrants;

    MockMvc mvc;

    @BeforeEach
    void setup() {
        storedGrants.set("{\"_permissionModelVersion\":6,\"grants\":{}}");
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @Test
    void memberCanListRootsWithoutHostPathsAndUseUploadEndpointsWhenUploadIsGranted() throws Exception {
        mvc.perform(get("/api/v1/library-roots").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].name").value("主书库"))
                .andExpect(jsonPath("$.items[0].configuredPath").value(""))
                .andExpect(jsonPath("$.items[0].canonicalPath").doesNotExist());

        mvc.perform(get("/api/v1/library-roots").with(user("admin").roles("ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].configuredPath").value("/srv/library"))
                .andExpect(jsonPath("$.items[0].canonicalPath").value("/srv/library"));

        mvc.perform(get("/api/v1/library-roots/content-storage").with(user("member").roles("MEMBER")))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/library-roots/check").with(user("member").roles("MEMBER")).with(csrf()))
                .andExpect(status().isForbidden());

        mvc.perform(get("/api/v1/book-uploads").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk());
        mvc.perform(post("/api/v1/book-uploads/precheck")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fingerprint\":\"" + HASH + "\",\"sizeBytes\":128}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.match").value("NONE"));
    }

    @Test
    void revokingMemberUploadBlocksUploadMutationsAndRootListingWhileRetainingView() throws Exception {
        storedGrants.set("{\"_permissionModelVersion\":6,\"grants\":{\"MEMBER\":[\"library.view\"]}}");

        mvc.perform(get("/api/v1/library-roots").with(user("member").roles("MEMBER")))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/book-uploads/precheck")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"fingerprint\":\"" + HASH + "\",\"sizeBytes\":128}"))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/v1/book-uploads")
                        .with(user("member").roles("MEMBER"))
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"libraryRootId\":\"" + ROOT_ID + "\",\"filename\":\"book.epub\",\"sizeBytes\":128}"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/book-uploads").with(user("member").roles("MEMBER")))
                .andExpect(status().isOk());
    }
}
