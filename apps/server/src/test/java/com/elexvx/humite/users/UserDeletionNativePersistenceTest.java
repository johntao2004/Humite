package com.elexvx.humite.users;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.PasswordPolicyService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.auth.SessionLifecycleService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.RecycleBinRepository;
import com.elexvx.humite.filemanagement.infrastructure.PrivateContentStore;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.security.crypto.password.PasswordEncoder;

@EnabledIfEnvironmentVariable(named = "HUMITE_NATIVE_TEST_URL", matches = ".+")
class UserDeletionNativePersistenceTest {
    @TempDir
    Path storageRoot;
    Path realStorageRoot;

    Connection connection;
    DSLContext db;
    String schema;
    PrivateContentStore files;
    UserRepository users;
    UserController controller;
    UUID ownerId;
    UUID adminId;
    UUID memberId;

    @BeforeEach
    void setup() throws Exception {
        String url = System.getenv("HUMITE_NATIVE_TEST_URL");
        String user = System.getenv("HUMITE_NATIVE_TEST_USER");
        String password = System.getenv("HUMITE_NATIVE_TEST_PASSWORD");
        connection = DriverManager.getConnection(url, user, password);
        schema = "humite_user_delete_" + UUID.randomUUID().toString().replace("-", "");
        connection.createStatement().execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).schemas(schema).defaultSchema(schema).load().migrate();
        connection.createStatement().execute("set search_path to " + schema + ",public");
        db = DSL.using(connection, SQLDialect.POSTGRES);

        realStorageRoot = storageRoot.toRealPath();
        files = new PrivateContentStore(realStorageRoot.toString(), "", "");
        files.initialize();
        @SuppressWarnings("unchecked")
        ObjectProvider<PrivateContentStore> filesProvider = mock(ObjectProvider.class);
        when(filesProvider.getIfAvailable()).thenReturn(files);
        users = new UserRepository(db, filesProvider);

        var audit = new AuditService(db);
        var permissions = new RolePermissionService(db, users, audit);
        @SuppressWarnings("unchecked")
        ObjectProvider<RolePermissionService> permissionsProvider = mock(ObjectProvider.class);
        when(permissionsProvider.getIfAvailable()).thenReturn(permissions);

        var passwordPolicy = mock(PasswordPolicyService.class);
        when(passwordPolicy.temporaryPassword()).thenReturn("TempPass123!");
        controller = new UserController(
                users,
                mock(PasswordEncoder.class),
                audit,
                passwordPolicy,
                mock(SessionLifecycleService.class),
                permissionsProvider);

        ownerId = users.create("owner", "站点所有者", "hash", UserRole.OWNER, false).id();
        adminId = users.create("admin", "管理员", "hash", UserRole.ADMIN, false).id();
        memberId = users.create("member", "成员", "hash", UserRole.MEMBER, false).id();
    }

    @AfterEach
    void cleanup() throws Exception {
        if (connection != null) {
            connection.createStatement().execute("set search_path to public");
            connection.createStatement().execute("drop schema " + schema + " cascade");
            connection.close();
        }
    }

    @Test
    void deletesNonOwnerWithAllForeignKeyRowsPreservingSharedDataAndCleaningPersonalStorage() throws Exception {
        UUID rootId = UUID.randomUUID();
        UUID bookId = UUID.randomUUID();
        UUID bookFileId = UUID.randomUUID();
        UUID recycleId = UUID.randomUUID();
        UUID articleId = UUID.randomUUID();
        UUID assetId = UUID.randomUUID();
        UUID vaultObjectId = UUID.randomUUID();
        UUID vaultStorageId = UUID.randomUUID();
        UUID categoryId = UUID.randomUUID();
        UUID coverAssetId = UUID.randomUUID();
        UUID fontId = UUID.randomUUID();
        UUID uploadId = UUID.randomUUID();
        UUID operationId = UUID.randomUUID();
        UUID previewToken = UUID.randomUUID();
        UUID versionId = UUID.randomUUID();
        UUID booklistId = UUID.randomUUID();
        UUID collectionId = UUID.randomUUID();

        db.execute("insert into library_roots(id, name, configured_path) values (?, '默认书库', '/tmp/lib')", rootId);
        db.execute("insert into books(id, title, sort_title, primary_author) values (?, '测试书籍', '测试书籍', '作者')", bookId);
        db.execute("""
                insert into book_files(id, book_id, library_root_id, relative_path, normalized_path, format,
                  status, size_bytes, modified_at, fingerprint, quick_fingerprint)
                values (?, ?, ?, 'test.epub', 'test.epub', 'EPUB', 'TRASHED', 1024, now(), 'fp-1', 'qfp-1')
                """, bookFileId, bookId, rootId);
        db.execute("""
                insert into recycle_bin_entries(id, book_file_id, library_root_id, original_path, trash_path,
                  fingerprint, size_bytes, deleted_by, expires_at)
                values (?, ?, ?, 'test.epub', '.humite-trash/test.epub', 'fp-1', 1024, ?, now() + interval '30 days')
                """, recycleId, bookFileId, rootId, memberId);
        db.execute("""
                insert into book_cover_assets(id, book_id, library_root_id, relative_path, fingerprint, mime_type,
                  width, height, source, created_by)
                values (?, ?, ?, 'cover.jpg', 'cfp-1', 'image/jpeg', 100, 150, 'CUSTOM', ?)
                """, coverAssetId, bookId, rootId, memberId);
        db.execute("""
                insert into book_uploads(id, requested_by, library_root_id, original_filename, staging_path, format,
                  declared_size_bytes, status, expires_at)
                values (?, ?, ?, 'up.epub', '/tmp/up.epub', 'EPUB', 1024, 'SUCCEEDED', now() + interval '1 day')
                """, uploadId, memberId, rootId);
        db.execute("""
                insert into file_operation_previews(token, requested_by, operation_type, source_path, expected_fingerprint, expires_at)
                values (?, ?, 'RENAME', 'a.epub', 'fp-1', now() + interval '5 minutes')
                """, previewToken, memberId);
        db.execute("""
                insert into file_operations(id, idempotency_key, requested_by, operation_type, status, source_path, expected_fingerprint)
                values (?, 'op-1', ?, 'RENAME', 'SUCCEEDED', 'a.epub', 'fp-1')
                """, operationId, memberId);
        db.execute("""
                insert into file_versions(id, book_file_id, library_root_id, version_path, source_path, fingerprint,
                  size_bytes, reason, created_by, expires_at)
                values (?, ?, ?, '.humite-versions/v1', 'test.epub', 'fp-1', 1024, 'BACKUP', ?, now() + interval '30 days')
                """, versionId, bookFileId, rootId, memberId);
        db.execute("""
                insert into reader_fonts(id, display_name, family_name, font_kind, source, status, format, mime_type,
                  size_bytes, fingerprint, uploaded_by)
                values (?, 'Test Font', 'TestFont', 'SERIF', 'CUSTOM', 'ENABLED', 'WOFF2', 'font/woff2', 2048, 'ffp-1', ?)
                """, fontId, memberId);
        db.execute("insert into categories(id, name, sort_order, created_by) values (?, '文学', 1, ?)", categoryId, memberId);
        db.execute("insert into book_categories(book_id, category_id, created_by) values (?, ?, ?)", bookId, categoryId, memberId);
        db.execute("insert into display_catalog_entries(id, catalog_id, book_id, sort_order, created_by) values (?, 1, ?, 1, ?)",
                UUID.randomUUID(), bookId, memberId);
        db.execute("insert into metadata_provider_settings(provider_id, enabled, updated_by) values ('OPEN_LIBRARY', true, ?)", memberId);
        db.execute("insert into ai_settings(id, enabled, updated_by) values (1, false, ?)", memberId);
        db.execute("""
                insert into ai_provider_settings(provider_id, label, provider_type, enabled, base_url, model, updated_by)
                values ('OPENAI', 'OpenAI', 'OPENAI_COMPATIBLE', false, 'https://api.openai.com/v1', 'gpt-4o-mini', ?)
                """, memberId);
        db.execute("update role_permission_policy set updated_by = ? where id = 1", memberId);
        db.execute("insert into audit_events(actor_id, event_type, subject_type, subject_id, outcome) values (?, 'LOGIN', 'USER', ?, 'SUCCEEDED')",
                memberId, memberId.toString());

        // User-owned personal records that cascade delete
        db.execute("""
                insert into annotations(id, user_id, book_id, annotation_type, locator)
                values (?, ?, ?, 'BOOKMARK', 'cfi(1)')
                """, UUID.randomUUID(), memberId, bookId);
        db.execute("insert into reading_positions(user_id, book_id, locator, progress) values (?, ?, 'cfi(1)', 0.5)", memberId, bookId);
        db.execute("insert into reading_time_daily(user_id, book_id, reading_date, seconds) values (?, ?, current_date, 120)", memberId, bookId);
        db.execute("insert into user_book_states(user_id, book_id, is_read, archived) values (?, ?, true, false)", memberId, bookId);
        db.execute("insert into booklists(id, owner_id, kind, visibility, title, sort_order) values (?, ?, 'PERSONAL', 'PRIVATE', '我的书单', 1)",
                booklistId, memberId);
        db.execute("insert into article_collections(id, owner_id, title, visibility) values (?, ?, '我的合集', 'PRIVATE')",
                collectionId, memberId);
        db.execute("insert into recovery_mailboxes(user_id, email) values (?, 'member@example.com')", memberId);
        db.execute("insert into two_factor_credentials(user_id, credential_version) values (?, ?)", memberId, UUID.randomUUID());
        long nowMs = System.currentTimeMillis();
        db.execute("""
                insert into spring_session(primary_id, session_id, creation_time, last_access_time, max_inactive_interval, expiry_time, principal_name)
                values (?, ?, ?, ?, 3600, ?, 'member')
                """, UUID.randomUUID().toString(), UUID.randomUUID().toString(), nowMs, nowMs, nowMs + 3_600_000L);

        // Vault files and DB rows
        db.execute("insert into personal_vault(user_id, envelope) values (?, '{}'::jsonb)", memberId);
        db.execute("insert into vault_objects(id, user_id, manifest, state) values (?, ?, '{}', '{}')", vaultObjectId, memberId);
        db.execute("insert into vault_chunks(user_id, object_id, chunk_index, storage_id, digest) values (?, ?, 0, ?, 'd1')",
                memberId, vaultObjectId, vaultStorageId);
        files.create("vault", memberId, vaultStorageId, new ByteArrayInputStream("cipher".getBytes(StandardCharsets.UTF_8)), 1024);

        // Public article and image asset transferred to site owner rather than broken/orphaned
        files.create("articles", memberId, assetId, new ByteArrayInputStream("pngdata".getBytes(StandardCharsets.UTF_8)), 1024);
        db.execute("insert into article_assets(id, owner_id, mime) values (?, ?, 'image/png')", assetId, memberId);
        db.execute("""
                insert into articles(id, owner_id, title, visibility, html, cover_asset_id)
                values (?, ?, '公开文章', 'PUBLIC', '<p>正文</p>', ?)
                """, articleId, memberId, assetId);

        assertThat(Files.exists(realStorageRoot.resolve("vault").resolve(memberId.toString()).resolve(vaultStorageId.toString()))).isTrue();
        assertThat(Files.exists(realStorageRoot.resolve("articles").resolve(memberId.toString()).resolve(assetId.toString()))).isTrue();

        // Owner cannot be deleted; self-deletion by admin is blocked; member deletion succeeds
        assertThat(assertThrows(ApiException.class, () -> controller.delete(ownerId, () -> "owner")).code())
                .isEqualTo("OWNER_DELETE_FORBIDDEN");
        assertThat(assertThrows(ApiException.class, () -> controller.delete(adminId, () -> "admin")).code())
                .isEqualTo("OWNER_REQUIRED");

        controller.delete(memberId, () -> "owner");

        assertThat(users.findById(memberId)).isEmpty();
        assertThat(db.fetchCount(db.selectFrom("spring_session").where("principal_name = 'member'"))).isZero();
        assertThat(db.fetchCount(db.selectFrom("personal_vault").where("user_id = ?", memberId))).isZero();
        assertThat(db.fetchCount(db.selectFrom("annotations").where("user_id = ?", memberId))).isZero();
        assertThat(db.fetchCount(db.selectFrom("booklists").where("owner_id = ?", memberId))).isZero();
        assertThat(db.fetchCount(db.selectFrom("file_operation_previews").where("token = ?", previewToken))).isZero();

        // Shared records remain with null attribution instead of failing or disappearing
        assertThat(db.fetchCount(db.selectFrom("books").where("id = ?", bookId))).isEqualTo(1);
        assertThat(db.fetchOne("select updated_by from metadata_provider_settings where provider_id = 'OPEN_LIBRARY'")
                .get("updated_by", UUID.class)).isNull();
        assertThat(db.fetchOne("select uploaded_by from reader_fonts where id = ?", fontId)
                .get("uploaded_by", UUID.class)).isNull();
        List<RecycleBinRepository.RecycleView> activeRecycle = new RecycleBinRepository(db).listActive();
        assertThat(activeRecycle).hasSize(1);
        assertThat(activeRecycle.getFirst().deletedBy()).isEmpty();

        // Articles & article assets were preserved under site owner and files moved cleanly
        assertThat(db.fetchOne("select owner_id from articles where id = ?", articleId)
                .get("owner_id", UUID.class)).isEqualTo(ownerId);
        assertThat(db.fetchOne("select owner_id from article_assets where id = ?", assetId)
                .get("owner_id", UUID.class)).isEqualTo(ownerId);
        assertThat(Files.exists(realStorageRoot.resolve("vault").resolve(memberId.toString()))).isFalse();
        assertThat(Files.exists(realStorageRoot.resolve("articles").resolve(memberId.toString()))).isFalse();
        assertThat(Files.exists(realStorageRoot.resolve("articles").resolve(ownerId.toString()).resolve(assetId.toString()))).isTrue();
        assertThat(db.fetchCount(db.selectFrom("audit_events").where("event_type = 'USER_DELETED'"))).isEqualTo(1);

        // Clean admin deletion (admin has no extra files)
        controller.delete(adminId, () -> "owner");
        assertThat(users.findById(adminId)).isEmpty();
    }
}
