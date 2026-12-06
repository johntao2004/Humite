package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.articles.ArticleService;
import com.elexvx.humite.articles.PublicWebFetcher;
import com.elexvx.humite.ai.AiMetadataService;
import com.elexvx.humite.catalog.BookRepository;
import com.elexvx.humite.catalog.knowledge.KnowledgeRepository;
import com.elexvx.humite.catalog.knowledge.KnowledgeService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.filemanagement.infrastructure.KnowledgeTextGateway;
import com.elexvx.humite.filemanagement.infrastructure.PrivateContentStore;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserRoleService;
import com.elexvx.humite.users.UserStatus;
import java.security.Principal;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.Result;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import tools.jackson.databind.json.JsonMapper;

class GuestAndUncappedRolePermissionTest {
    private static final UUID BOOK_ID = UUID.fromString("00000000-0000-4000-8000-000000000101");
    private static final UUID ARTICLE_ID = UUID.fromString("00000000-0000-4000-8000-000000000202");
    private static final UUID ASSET_ID = UUID.fromString("00000000-0000-4000-8000-000000000303");

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    private static final class Fixture {
        final AtomicReference<String> storedGrants = new AtomicReference<>("{\"_permissionModelVersion\":7,\"grants\":{}}");
        final AtomicLong revision = new AtomicLong(1L);
        final UserRepository users = mock(UserRepository.class);
        final AuditService audit = mock(AuditService.class);
        final RolePermissionService permissions;

        Fixture() {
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
            HumiteUser owner = user("owner", UserRole.OWNER);
            HumiteUser admin = user("admin", UserRole.ADMIN);
            HumiteUser member = user("member", UserRole.MEMBER);
            when(users.findByUsername("owner")).thenReturn(Optional.of(owner));
            when(users.findByUsername("admin")).thenReturn(Optional.of(admin));
            when(users.findByUsername("member")).thenReturn(Optional.of(member));
            when(users.findById(admin.id())).thenReturn(Optional.of(admin));
            when(users.findById(member.id())).thenReturn(Optional.of(member));
            permissions = new RolePermissionService(dsl, users, audit, HumiteMessages.defaultInstance());
        }

        private static HumiteUser user(String name, UserRole role) {
            return new HumiteUser(UUID.nameUUIDFromBytes(name.getBytes()), name, name, "hash", role,
                    UserStatus.ACTIVE, false, null, null);
        }
    }

    private static <T> org.springframework.beans.factory.ObjectProvider<T> provider(T instance) {
        return new org.springframework.beans.factory.ObjectProvider<>() {
            @Override public T getObject() { return instance; }
            @Override public T getObject(Object... args) { return instance; }
            @Override public T getIfAvailable() { return instance; }
            @Override public T getIfUnique() { return instance; }
        };
    }

    private MockHttpServletResponse anonymousRequest(RolePermissionFilter filter, String uri) throws Exception {
        var response = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET", uri), response, (req, res) -> response.setStatus(200));
        return response;
    }

    @Test
    void guestDefaultsMatchPublicRoutesAndToggleFilterEnforcement() throws Exception {
        var fixture = new Fixture();
        var guest = fixture.permissions.snapshot(null);
        assertThat(guest.role()).isEqualTo(UserRole.GUEST);
        assertThat(guest.grants()).containsExactlyInAnyOrder(
                "library.view",
                "library.query",
                "library.details.view",
                "library.search.view",
                "reader.read",
                "virtual.view",
                "booklists.view",
                "booklists.details.view");

        var filter = new RolePermissionFilter(fixture.users, fixture.permissions);
        assertThat(anonymousRequest(filter, "/api/v1/display-books").getStatus()).isEqualTo(200);
        assertThat(anonymousRequest(filter, "/api/v1/display-books/" + BOOK_ID + "/cover").getStatus()).isEqualTo(200);
        assertThat(anonymousRequest(filter, "/api/v1/display-books/" + BOOK_ID + "/download").getStatus()).isEqualTo(401);
        assertThat(anonymousRequest(filter, "/api/v1/articles").getStatus()).isEqualTo(401);
        assertThat(anonymousRequest(filter, "/api/v1/knowledge").getStatus()).isEqualTo(401);
        assertThat(anonymousRequest(filter, "/api/v1/reader-fonts").getStatus()).isEqualTo(200);

        fixture.storedGrants.set("""
                {"_permissionModelVersion":7,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view"],"GUEST":["articles.view","library.view","library.download","knowledge.view"]}}
                """);

        assertThat(anonymousRequest(filter, "/api/v1/display-books").getStatus()).isEqualTo(401);
        assertThat(anonymousRequest(filter, "/api/v1/booklists").getStatus()).isEqualTo(401);
        assertThat(anonymousRequest(filter, "/api/v1/articles").getStatus()).isEqualTo(200);
        assertThat(anonymousRequest(filter, "/api/v1/knowledge").getStatus()).isEqualTo(200);
        assertThat(anonymousRequest(filter, "/api/v1/display-books/" + BOOK_ID + "/download").getStatus()).isEqualTo(200);
        assertThat(anonymousRequest(filter, "/api/v1/reader-fonts").getStatus()).isEqualTo(401);
    }

    @Test
    void uncappedGrantsAllowMemberAdminAndDelegatedRolesManageWhileRejectingGuestAssignment() {
        var fixture = new Fixture();
        Principal owner = () -> "owner";
        Principal admin = () -> "admin";
        Principal member = () -> "member";

        var current = fixture.permissions.policy();
        var next = new EnumMap<UserRole, Set<String>>(UserRole.class);
        current.grants().forEach((role, codes) -> {
            if (role != UserRole.OWNER) {
                next.put(role, new HashSet<>(codes));
            }
        });
        next.get(UserRole.ADMIN).add("roles.manage");
        next.get(UserRole.MEMBER).add("library.files");
        next.get(UserRole.GUEST).add("articles.view");

        var saved = fixture.permissions.update(new RolePermissionService.Policy(current.revision(), next), owner);
        assertThat(saved.grants().get(UserRole.ADMIN)).contains("roles.manage");
        assertThat(saved.grants().get(UserRole.MEMBER)).contains("library.files");
        assertThat(saved.grants().get(UserRole.GUEST)).contains("articles.view");

        // Delegated ADMIN with roles.manage can now grant MEMBER roles.manage and save policy updates.
        var delegated = new EnumMap<UserRole, Set<String>>(UserRole.class);
        saved.grants().forEach((role, codes) -> {
            if (role != UserRole.OWNER) {
                delegated.put(role, new HashSet<>(codes));
            }
        });
        delegated.get(UserRole.MEMBER).add("roles.manage");
        var savedByAdmin = fixture.permissions.update(new RolePermissionService.Policy(saved.revision(), delegated), admin);
        assertThat(savedByAdmin.grants().get(UserRole.MEMBER)).contains("roles.manage");

        // UserRoleService and UserRepository reject GUEST as an assignable user account role.
        var realRepo = new UserRepository(mock(DSLContext.class));
        assertThat(assertThrows(ApiException.class,
                () -> realRepo.create("guest-user", "访客用户", "hash", UserRole.GUEST, false)).code())
                .isEqualTo("INVALID_USER_ROLE");
        var roles = new UserRoleService(fixture.users, fixture.audit, provider(fixture.permissions));
        UUID memberId = fixture.users.findByUsername("member").orElseThrow().id();
        assertThat(assertThrows(ApiException.class,
                () -> roles.change(memberId, UserRole.MEMBER, UserRole.GUEST, owner)).code())
                .isEqualTo("INVALID_USER_ROLE");
        UUID adminId = fixture.users.findByUsername("admin").orElseThrow().id();
        assertThat(assertThrows(ApiException.class,
                () -> roles.change(adminId, UserRole.GUEST, UserRole.ADMIN, member)).code())
                .isEqualTo("INVALID_USER_ROLE");
    }

    @Test
    @SuppressWarnings("unchecked")
    void anonymousArticleAndKnowledgeServicesServeStrictlyPublicDataOnlyWhenGuestGranted() throws Exception {
        var fixture = new Fixture();
        DSLContext articleDb = mock(DSLContext.class);
        PrivateContentStore store = mock(PrivateContentStore.class);
        var articleService = new ArticleService(
                articleDb, fixture.users, mock(PublicWebFetcher.class), store, (AiMetadataService) null, new JsonMapper(), fixture.permissions);

        assertThat(assertThrows(ApiException.class, () -> articleService.list(null)).code()).isEqualTo("AUTH_REQUIRED");
        assertThat(assertThrows(ApiException.class, () -> articleService.get(ARTICLE_ID, null)).code()).isEqualTo("AUTH_REQUIRED");
        assertThat(assertThrows(ApiException.class, () -> articleService.image(ASSET_ID, null)).code()).isEqualTo("AUTH_REQUIRED");
        verifyNoInteractions(articleDb, store);

        KnowledgeRepository knowledgeRepo = mock(KnowledgeRepository.class);
        var knowledgeService = new KnowledgeService(
                mock(BookRepository.class), knowledgeRepo, mock(KnowledgeTextGateway.class), mock(AiMetadataService.class), null,
                provider(fixture.permissions));
        assertThat(assertThrows(ApiException.class, () -> knowledgeService.list(null)).code()).isEqualTo("PERMISSION_DENIED");
        verifyNoInteractions(knowledgeRepo);

        fixture.storedGrants.set("""
                {"_permissionModelVersion":7,"grants":{"ADMIN":["library.view"],"MEMBER":["library.view"],"GUEST":["library.view","articles.view","articles.read","knowledge.view"]}}
                """);

        Result<Record> emptyResult = mock(Result.class);
        when(emptyResult.intoMaps()).thenReturn(List.of());
        when(articleDb.fetch(anyString())).thenReturn(emptyResult);
        assertThat(articleService.list(null)).isEmpty();
        verify(articleDb).fetch(org.mockito.ArgumentMatchers.contains("visibility='PUBLIC'"));

        when(knowledgeRepo.listPublic()).thenReturn(List.of());
        assertThat(knowledgeService.list(null)).isEmpty();
        verify(knowledgeRepo).listPublic();
    }
}
