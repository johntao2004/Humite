package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.updates.SystemUpdateModels.AutoCheckClaim;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.ObjectMapper;

@EnabledIfEnvironmentVariable(named = "HUMITE_NATIVE_TEST_URL", matches = ".+")
class SystemUpdateNativePersistenceTest {
    private Connection connection;
    private DSLContext db;
    private String schema;

    @BeforeEach
    void setup() throws Exception {
        String url = System.getenv("HUMITE_NATIVE_TEST_URL");
        String user = System.getenv("HUMITE_NATIVE_TEST_USER");
        String password = System.getenv("HUMITE_NATIVE_TEST_PASSWORD");
        connection = DriverManager.getConnection(url, user, password);
        schema = "humite_updates_" + UUID.randomUUID().toString().replace("-", "");
        connection.createStatement().execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).schemas(schema).defaultSchema(schema).load().migrate();
        connection.createStatement().execute("set search_path to " + schema + ",public");
        db = DSL.using(connection, SQLDialect.POSTGRES);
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
    void flywayV10ConstraintsSingleActiveJobIndexJsonbRoundTripAndLeaseClaimWorkEndToEnd() {
        var repo = new SystemUpdateRepository(db, new ObjectMapper());
        var users = new UserRepository(db);
        var admin = users.create("admin", "Admin", "hash", UserRole.ADMIN, false);

        // V10 seeds singleton state id=1 and supports re-insert with only id=1 (e2e/lib/db.mjs compatibility).
        SystemUpdateStateRecord seeded = repo.ensureAndGetState();
        assertThat(seeded.autoCheckEnabled()).isTrue();
        assertThat(seeded.channel()).isEqualTo(UpdateChannel.STABLE);
        assertThat(seeded.checkIntervalHours()).isEqualTo(24);
        assertThat(seeded.lastCheckStatus()).isEqualTo(CheckStatus.IDLE);
        db.execute("insert into system_update_state(id) values (1) on conflict (id) do nothing");

        // CHECK constraints reject invalid values.
        assertThatThrownBy(() -> db.execute("insert into system_update_state(id) values (2)"))
                .hasCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> db.execute("update system_update_state set channel = 'NIGHTLY' where id = 1"))
                .hasCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> db.execute("update system_update_state set check_interval_hours = 0 where id = 1"))
                .hasCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> db.execute("update system_update_state set check_interval_hours = 169 where id = 1"))
                .hasCauseInstanceOf(SQLException.class);
        assertThatThrownBy(() -> db.execute("update system_update_state set last_check_status = 'BROKEN' where id = 1"))
                .hasCauseInstanceOf(SQLException.class);

        // Atomic auto-check lease claim works once, blocks concurrent claim, and recovers after interval.
        Instant t0 = Instant.parse("2026-11-23T12:00:00Z");
        Optional<AutoCheckClaim> firstClaim = repo.tryClaimAutoCheck(t0, Duration.ofMinutes(2));
        assertThat(firstClaim).isPresent();
        assertThat(repo.tryClaimAutoCheck(t0.plusSeconds(30), Duration.ofMinutes(2))).isEmpty();

        var rel = new GitHubReleaseClient.RemoteRelease(
                "v1.2.0", SemVer.parse("1.2.0"), "1.2.0", "Release notes", "https://example.com", false,
                OffsetDateTime.ofInstant(t0, ZoneOffset.UTC));
        repo.recordCheckRelease(OffsetDateTime.ofInstant(t0, ZoneOffset.UTC), CheckStatus.UPDATE_AVAILABLE, "\"etag-1\"", rel);
        assertThat(repo.tryClaimAutoCheck(t0.plus(Duration.ofHours(23)), Duration.ofMinutes(2))).isEmpty();
        assertThat(repo.tryClaimAutoCheck(t0.plus(Duration.ofHours(25)), Duration.ofMinutes(2))).isPresent();
        repo.releaseAutoCheckLease();

        // JSONB manual_steps round-trip + blocked jobs do not block active jobs.
        List<ManualUpgradeStep> steps = List.of(
                new ManualUpgradeStep("Pull", "Pull target", "docker compose pull app worker"),
                new ManualUpgradeStep("Restart", "Up", "docker compose up -d app worker")
        );
        UpgradeJobView blocked1 = repo.recordBlockedJob(
                "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE,
                "DOCKER_SOCKET_MISSING", "Missing socket", steps, admin.id());
        UpgradeJobView blocked2 = repo.recordBlockedJob(
                "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE,
                "DOCKER_SOCKET_MISSING", "Missing socket again", steps, admin.id());
        assertThat(blocked1.manualSteps()).isEqualTo(steps);
        assertThat(blocked2.status()).isEqualTo(UpgradeJobStatus.BLOCKED);

        // Single active job partial unique index enforces 1 in-flight job across distinct active statuses.
        UpgradeJobView active1 = repo.createActiveJob(
                "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED, "Pending", List.of(), admin.id());
        assertThat(repo.updateJobProgress(active1.id(), UpgradeJobStatus.APPLYING, "APPLYING", 75, "Applying")).isTrue();

        assertThatThrownBy(() -> repo.createActiveJob(
                "v1.2.0", "1.2.0", "1.0.0", UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED, "Conflict", List.of(), admin.id()))
                .isInstanceOf(ApiException.class)
                .satisfies(ex -> assertThat(((ApiException) ex).code()).isEqualTo("UPGRADE_ALREADY_IN_PROGRESS"));

        assertThat(repo.transitionInFlightToSucceeded(active1.id(), "Done")).isTrue();
        UpgradeJobView active2 = repo.createActiveJob(
                "v1.3.0", "1.3.0", "1.2.0", UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED, "Second job after completion", List.of(), admin.id());
        assertThat(active2.status()).isEqualTo(UpgradeJobStatus.PENDING);

        // Deleting actor sets requested_by / updated_by to NULL (ON DELETE SET NULL).
        repo.updateSettings(true, UpdateChannel.PRERELEASE, 12, true, false, admin.id());
        db.execute("delete from app_users where id = ?", admin.id());
        assertThat(repo.ensureAndGetState().updatedBy()).isNull();
        assertThat(repo.findJob(active2.id())).get().extracting(UpgradeJobView::requestedBy).isNull();

        // Channel-guarded check write ignores stale PRERELEASE result after channel switched to STABLE,
        // oversized ETag (>255) is omitted cleanly without SQLSTATE 22001, and FAILED job unblocks next createActiveJob.
        repo.updateSettings(true, UpdateChannel.STABLE, 24, true, true, null);
        var stalePreRel = new GitHubReleaseClient.RemoteRelease(
                "v9.9.9-rc.1", SemVer.parse("9.9.9-rc.1"), "RC", "notes", "https://example.com", true,
                OffsetDateTime.ofInstant(t0, ZoneOffset.UTC));
        SystemUpdateStateRecord afterStaleCheck = repo.recordCheckRelease(
                UpdateChannel.PRERELEASE, OffsetDateTime.ofInstant(t0, ZoneOffset.UTC),
                CheckStatus.UPDATE_AVAILABLE, "\"etag\"", stalePreRel);
        assertThat(afterStaleCheck.channel()).isEqualTo(UpdateChannel.STABLE);
        assertThat(afterStaleCheck.latestTag()).isNull();

        String oversizedEtag = "\"" + "e".repeat(260) + "\"";
        SystemUpdateStateRecord afterLongEtag = repo.recordCheckRelease(
                UpdateChannel.STABLE, OffsetDateTime.ofInstant(t0, ZoneOffset.UTC),
                CheckStatus.UPDATE_AVAILABLE, oversizedEtag, rel);
        assertThat(afterLongEtag.lastEtag()).isNull();
        assertThat(afterLongEtag.latestTag()).isEqualTo("v1.2.0");

        assertThat(repo.completeJob(active2.id(), UpgradeJobStatus.FAILED, "FAILED", 0,
                "Failed", "UPGRADE_INTERRUPTED", "Restart interrupted", null)).isTrue();
        UpgradeJobView active3 = repo.createActiveJob(
                "v1.3.0", "1.3.0", "1.2.0", UpdateChannel.STABLE,
                UpgradeStrategy.SIMULATED, "Unblocked after failure", List.of(), null);
        assertThat(active3.status()).isEqualTo(UpgradeJobStatus.PENDING);
    }
}
