package com.elexvx.humite.users;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.filemanagement.infrastructure.PrivateContentStore;
import java.io.IOException;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

// 用户模块查询与命令网关；对外返回领域对象，保留 SQL 记录映射在模块内。
// User-module query/command gateway; returns domain objects and keeps SQL record mapping internal.
@Repository
public class UserRepository {
    private static final Logger log = LoggerFactory.getLogger(UserRepository.class);
    private static final String UPDATE_PASSWORD = """
            update app_users set password_hash = ?, must_change_password = false,
              password_changed_at = now(), updated_at = now() where id = ?
            """;
    private final DSLContext dsl;
    private final PrivateContentStore files;

    public UserRepository(DSLContext dsl) {
        this(dsl, (PrivateContentStore) null);
    }

    @Autowired
    public UserRepository(DSLContext dsl, ObjectProvider<PrivateContentStore> filesProvider) {
        this(dsl, filesProvider == null ? null : filesProvider.getIfAvailable());
    }

    private UserRepository(DSLContext dsl, PrivateContentStore files) {
        this.dsl = dsl;
        this.files = files;
    }

    public HumiteUser updateProfile(UUID id, String username, String displayName) {
        try {
            dsl.execute("update app_users set username = ?, display_name = ?, updated_at = now() where id = ?", username, displayName, id);
        } catch (org.jooq.exception.DataAccessException error) {
            if ("23505".equals(error.sqlState())) throw ApiException.localizedConflict("USERNAME_EXISTS", "error.user.username_exists");
            throw error;
        }
        return findById(id).orElseThrow();
    }

    public HumiteUser updatePreferredLanguage(UUID id, String preferredLanguage) {
        dsl.execute(
                "update app_users set preferred_language = ?, updated_at = now() where id = ?",
                preferredLanguage, id);
        return findById(id).orElseThrow();
    }

    public void revokeSessionsByUsername(String username) {
        dsl.execute("delete from spring_session where principal_name = ?", username);
    }

    public long count() {
        return dsl.fetchCount(dsl.selectFrom("app_users"));
    }

    public Optional<HumiteUser> findByUsername(String username) {
        return dsl.fetchOptional("select * from app_users where lower(username) = lower(?)", username).map(this::map);
    }

    public Optional<HumiteUser> findById(UUID id) {
        return dsl.fetchOptional("select * from app_users where id = ?", id).map(this::map);
    }

    public Optional<HumiteUser> findOwner() {
        return dsl.fetchOptional("select * from app_users where role = 'OWNER' order by created_at limit 1").map(this::map);
    }

    public List<HumiteUser> findAll() {
        return dsl.fetch("select * from app_users order by case role when 'OWNER' then 0 when 'ADMIN' then 1 else 2 end, created_at")
                .map(this::map);
    }

    @Transactional
    public HumiteUser create(String username, String displayName, String hash, UserRole role, boolean mustChangePassword) {
        if (role == UserRole.GUEST) {
            throw ApiException.localizedBadRequest("INVALID_USER_ROLE", "error.user.guest_role_not_assignable");
        }
        UUID id = UUID.randomUUID();
        dsl.execute("""
                insert into app_users(id, username, display_name, password_hash, role, must_change_password)
                values (?, ?, ?, ?, ?, ?)
                """, id, username.toLowerCase(Locale.ROOT), displayName, hash, role.name(), mustChangePassword);
        return findById(id).orElseThrow();
    }

    @Transactional
    public Optional<HumiteUser> createOwnerIfEmpty(String username, String displayName, String hash) {
        // 事务级锁把“检查空库”和“创建站点所有者”串行化，避免并发初始化。
        // A transaction-scoped lock serializes the empty-user check and owner creation across concurrent setup requests.
        dsl.execute("select pg_advisory_xact_lock(hashtext('humite-owner-initialization'))");
        if (count() > 0) return Optional.empty();
        return Optional.of(create(username, displayName, hash, UserRole.OWNER, false));
    }

    public void recordLogin(UUID id) {
        dsl.execute("update app_users set last_login_at = now(), updated_at = now() where id = ?", id);
    }

    public void updatePassword(UUID id, String hash) {
        dsl.execute(UPDATE_PASSWORD, hash, id);
    }

    public boolean updatePasswordIfCurrent(UUID id, String expectedHash, String hash) {
        return dsl.execute(UPDATE_PASSWORD + "and password_hash = ? and status = 'ACTIVE'", hash, id, expectedHash) == 1;
    }

    @Transactional
    public HumiteUser setTemporaryPassword(UUID id, String hash) {
        var user = findById(id).orElseThrow();
        dsl.execute("""
                update app_users set password_hash = ?, must_change_password = true,
                  password_changed_at = now(), updated_at = now() where id = ?
                """, hash, id);
        dsl.execute("delete from spring_session where principal_name = ?", user.username());
        return findById(id).orElseThrow();
    }

    public void revokeSessions(UUID id) {
        var user = findById(id).orElseThrow();
        dsl.execute("delete from spring_session where principal_name = ?", user.username());
    }

    @Transactional
    public HumiteUser toggleStatus(UUID id) {
        var current = findById(id).orElseThrow();
        var next = current.status() == UserStatus.ACTIVE ? UserStatus.DISABLED : UserStatus.ACTIVE;
        dsl.execute("update app_users set status = ?, updated_at = now() where id = ?", next.name(), id);
        if (next == UserStatus.DISABLED) {
            dsl.execute("delete from spring_session where principal_name = ?", current.username());
        }
        return findById(id).orElseThrow();
    }

    public HumiteUser changeRole(UUID id, UserRole expected, UserRole role) {
        if (role == UserRole.OWNER || expected == UserRole.OWNER) throw ApiException.localizedForbidden("OWNER_ROLE_FIXED", "error.user.owner_role_fixed");
        if (role == UserRole.GUEST || expected == UserRole.GUEST) {
            throw ApiException.localizedBadRequest("INVALID_USER_ROLE", "error.user.guest_role_not_assignable");
        }
        if (dsl.execute("update app_users set role = ?, updated_at = now() where id = ? and role = ? and role <> 'OWNER'", role.name(), id, expected.name()) != 1)
            throw ApiException.localizedConflict("USER_ROLE_CONFLICT", "error.user.role_conflict");
        return findById(id).orElseThrow();
    }

    @Transactional
    public void deleteUser(UUID targetId, UUID replacementOwnerId, String targetUsername) {
        dsl.execute("delete from spring_session where principal_name = ?", targetUsername);
        boolean transferArticles = replacementOwnerId != null && !replacementOwnerId.equals(targetId);
        int movedAssets = 0;
        if (transferArticles) {
            movedAssets = dsl.execute("update article_assets set owner_id = ? where owner_id = ?", replacementOwnerId, targetId);
            dsl.execute("update articles set owner_id = ? where owner_id = ?", replacementOwnerId, targetId);
        }
        if (dsl.execute("delete from app_users where id = ? and role <> 'OWNER'", targetId) != 1) {
            throw ApiException.localizedNotFound("USER_NOT_FOUND", "error.user.not_found");
        }
        if (files != null) {
            boolean shouldMoveAssets = transferArticles && movedAssets > 0;
            runAfterCommit(() -> cleanupPrivateStorage(targetId, replacementOwnerId, shouldMoveAssets));
        }
    }

    private void runAfterCommit(Runnable action) {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    action.run();
                }
            });
            return;
        }
        action.run();
    }

    private void cleanupPrivateStorage(UUID targetId, UUID replacementOwnerId, boolean moveArticleAssets) {
        try {
            files.deleteOwnerDirectory("vault", targetId);
        } catch (IOException exception) {
            log.warn("Failed to delete vault directory for removed user={}: {}", targetId, exception.getMessage());
        }
        if (moveArticleAssets) {
            try {
                files.moveOwnerDirectory("articles", targetId, replacementOwnerId);
            } catch (IOException exception) {
                log.warn("Failed to transfer article assets directory from user={} to owner={}: {}",
                        targetId, replacementOwnerId, exception.getMessage());
            }
        }
    }

    private HumiteUser map(Record record) {
        return new HumiteUser(
                record.get("id", UUID.class),
                record.get("username", String.class),
                record.get("display_name", String.class),
                record.get("password_hash", String.class),
                UserRole.valueOf(record.get("role", String.class)),
                UserStatus.valueOf(record.get("status", String.class)),
                Boolean.TRUE.equals(record.get("must_change_password", Boolean.class)),
                record.get("created_at", OffsetDateTime.class),
                record.get("last_login_at", OffsetDateTime.class),
                record.get("preferred_language", String.class));
    }
}
