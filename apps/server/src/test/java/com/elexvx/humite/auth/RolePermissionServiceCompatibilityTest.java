package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.junit.jupiter.api.Test;

class RolePermissionServiceCompatibilityTest {
    private RolePermissionService serviceFor(String grants) {
        var dsl = mock(DSLContext.class);
        var row = mock(Record.class);
        when(dsl.fetchOne(org.mockito.ArgumentMatchers.anyString())).thenReturn(row);
        when(row.get("revision", Long.class)).thenReturn(3L);
        when(row.get("grants", String.class)).thenReturn(grants);
        return new RolePermissionService(dsl, mock(UserRepository.class), mock(AuditService.class));
    }

    @Test void legacyPoliciesInheritQueryAndDownloadFromTheirFormerCapabilities() {
        var policy = serviceFor("{\"ADMIN\":[\"library.view\",\"reader.read\"],\"MEMBER\":[\"library.view\",\"reader.read\"]}").policy();
        assertThat(policy.grants().get(UserRole.ADMIN)).contains("library.query", "library.download");
        assertThat(policy.grants().get(UserRole.MEMBER)).contains("library.query", "library.download").doesNotContain("library.files");
    }

    @Test void versionedPoliciesKeepNewCapabilityRevocationsWithoutRoleCeilings() {
        var policy = serviceFor("{\"_permissionModelVersion\":2,\"grants\":{\"ADMIN\":[\"library.view\",\"reader.read\",\"booklists.view\",\"articles.view\",\"notes.view\",\"settings.ai.view\",\"settings.ai.edit\"],\"MEMBER\":[\"library.view\",\"reader.read\",\"library.files\"]}}").policy();
        assertThat(policy.grants().get(UserRole.ADMIN)).doesNotContain("library.query", "library.download");
        assertThat(policy.grants().get(UserRole.MEMBER)).doesNotContain("library.query", "library.download")
            .contains("library.files");
        assertThat(policy.grants().get(UserRole.ADMIN)).contains("library.details.view", "booklists.details.view", "articles.read", "articles.annotate", "articles.collections.view",
            "articles.collections.details.view", "notes.books.view", "notes.articles.view", "notes.posts.view", "settings.metadata.view", "settings.metadata.edit");
        assertThat(policy.grants().get(UserRole.ADMIN)).doesNotContain("library.search.view");
        assertThat(policy.grants().get(UserRole.GUEST)).containsExactlyInAnyOrder("library.view", "library.query",
            "library.details.view", "library.search.view", "reader.read", "virtual.view", "booklists.view",
            "booklists.details.view");
    }

    @Test void versionThreeDoesNotRestoreIndependentlyRevokedPageScopes() {
        var policy = serviceFor("{\"_permissionModelVersion\":3,\"grants\":{\"ADMIN\":[\"library.view\",\"articles.view\",\"articles.collections.view\",\"booklists.view\",\"notes.view\",\"notes.posts.view\",\"settings.ai.view\"]}}").policy();
        assertThat(policy.grants().get(UserRole.ADMIN)).doesNotContain("library.details.view", "articles.read",
            "booklists.details.view", "notes.books.view", "notes.articles.view", "settings.metadata.view");
        assertThat(policy.grants().get(UserRole.ADMIN)).contains("articles.collections.view", "notes.posts.view")
            .doesNotContain("articles.collections.details.view", "notes.books.view");
    }

    @Test void v3InheritsArticleAnnotationsAndVaultActionsButV4KeepsTheirRevocations() {
        var v3 = serviceFor("{\"_permissionModelVersion\":3,\"grants\":{\"ADMIN\":[\"articles.read\",\"vault.use\"],\"MEMBER\":[\"articles.view\",\"vault.use\"]}}").policy();
        assertThat(v3.grants().get(UserRole.ADMIN)).contains("articles.annotate", "vault.read", "vault.upload", "vault.delete");
        var v4 = serviceFor("{\"_permissionModelVersion\":4,\"grants\":{\"ADMIN\":[\"articles.read\",\"library.view\",\"reader.read\",\"reader.annotate\",\"vault.use\"],\"MEMBER\":[\"articles.read\",\"library.view\",\"reader.read\",\"reader.annotate\",\"vault.use\"]}}").policy();
        assertThat(v4.grants().get(UserRole.ADMIN)).doesNotContain("articles.annotate", "vault.read", "vault.upload", "vault.delete");
        assertThat(v4.grants().get(UserRole.ADMIN)).contains("reader.annotate");
    }

    @Test void v4MigratesSystemUpdatesToAdminOnlyAndV5KeepsExplicitRevocations() {
        var v4 = serviceFor("{\"_permissionModelVersion\":4,\"grants\":{\"ADMIN\":[\"library.view\",\"settings.site.view\"],\"MEMBER\":[\"library.view\"]}}").policy();
        assertThat(v4.grants().get(UserRole.ADMIN)).contains("settings.updates.view", "settings.updates.manage");
        assertThat(v4.grants().get(UserRole.MEMBER)).doesNotContain("settings.updates.view", "settings.updates.manage");

        var v5Revoked = serviceFor("{\"_permissionModelVersion\":5,\"grants\":{\"ADMIN\":[\"library.view\"]}}").policy();
        assertThat(v5Revoked.grants().get(UserRole.ADMIN)).doesNotContain("settings.updates.view", "settings.updates.manage");

        var v5MissingPrerequisite = serviceFor("{\"_permissionModelVersion\":5,\"grants\":{\"ADMIN\":[\"library.view\",\"settings.updates.manage\"]}}").policy();
        assertThat(v5MissingPrerequisite.grants().get(UserRole.ADMIN)).doesNotContain("settings.updates.view", "settings.updates.manage");
    }

    @Test void v5MigratesMemberUploadWhenLibraryViewIsGrantedAndV6KeepsExplicitRevocations() {
        var v5 = serviceFor("{\"_permissionModelVersion\":5,\"grants\":{\"ADMIN\":[\"library.view\"],\"MEMBER\":[\"library.view\"]}}").policy();
        assertThat(v5.grants().get(UserRole.MEMBER)).contains("library.upload");

        var v6Revoked = serviceFor("{\"_permissionModelVersion\":6,\"grants\":{\"ADMIN\":[\"library.view\"],\"MEMBER\":[\"library.view\"]}}").policy();
        assertThat(v6Revoked.grants().get(UserRole.MEMBER)).doesNotContain("library.upload");

        var v6MissingPrerequisite = serviceFor("{\"_permissionModelVersion\":6,\"grants\":{\"ADMIN\":[\"library.view\"],\"MEMBER\":[\"library.upload\"]}}").policy();
        assertThat(v6MissingPrerequisite.grants().get(UserRole.MEMBER)).doesNotContain("library.view", "library.upload");
    }
}
