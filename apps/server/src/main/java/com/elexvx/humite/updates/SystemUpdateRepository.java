package com.elexvx.humite.updates;

import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.updates.SystemUpdateModels.AutoCheckClaim;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.jooq.exception.DataAccessException;
import org.springframework.stereotype.Repository;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

/**
 * jOOQ repository for system update check state, auto-check lease claims, and upgrade job lifecycle.
 */
@Repository
public class SystemUpdateRepository {
    private static final TypeReference<List<ManualUpgradeStep>> MANUAL_STEPS_TYPE = new TypeReference<>() {
    };

    private static final String SELECT_JOB = """
            select id, target_tag, target_version, from_version, channel, strategy, status, stage,
                   progress_percent, message, error_code, error_detail,
                   manual_steps::text as manual_steps_text,
                   requested_by, started_at, completed_at, updated_at
              from system_upgrade_jobs
            """;

    private final DSLContext dsl;
    private final ObjectMapper json;

    public SystemUpdateRepository(DSLContext dsl, ObjectMapper json) {
        this.dsl = dsl;
        this.json = json;
    }

    public SystemUpdateStateRecord ensureAndGetState() {
        Optional<SystemUpdateStateRecord> existing = findState();
        if (existing.isPresent()) {
            return existing.get();
        }
        dsl.execute("insert into system_update_state(id) values (1) on conflict (id) do nothing");
        return findState().orElseThrow();
    }

    public SystemUpdateStateRecord updateSettings(
            boolean autoCheckEnabled,
            UpdateChannel channel,
            int checkIntervalHours,
            boolean clearEtag,
            boolean clearCachedRelease,
            UUID updatedBy) {
        ensureStateRowExists();
        dsl.execute("""
                update system_update_state
                   set auto_check_enabled = ?,
                       channel = ?,
                       check_interval_hours = ?,
                       last_etag = case when ? then null else last_etag end,
                       latest_tag = case when ? then null else latest_tag end,
                       latest_version = case when ? then null else latest_version end,
                       latest_name = case when ? then null else latest_name end,
                       latest_notes = case when ? then null else latest_notes end,
                       latest_html_url = case when ? then null else latest_html_url end,
                       latest_prerelease = case when ? then false else latest_prerelease end,
                       latest_published_at = case when ? then null else latest_published_at end,
                       last_check_status = case
                           when ? and last_check_status = 'UPDATE_AVAILABLE' then 'UP_TO_DATE'
                           else last_check_status
                       end,
                       updated_by = ?,
                       updated_at = now()
                 where id = 1
                """,
                autoCheckEnabled,
                channel.name(),
                checkIntervalHours,
                clearEtag,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                clearCachedRelease,
                updatedBy);
        return ensureAndGetState();
    }

    private static final int MAX_ETAG_LENGTH = 255;
    private static final int MAX_TAG_LENGTH = 100;

    public SystemUpdateStateRecord dismissTag(String tagName, UUID updatedBy) {
        ensureStateRowExists();
        dsl.execute("""
                update system_update_state
                   set dismissed_tag = ?,
                       updated_by = ?,
                       updated_at = now()
                 where id = 1
                """, truncate(tagName, MAX_TAG_LENGTH), updatedBy);
        return ensureAndGetState();
    }

    public Optional<AutoCheckClaim> tryClaimAutoCheck(Instant now, Duration leaseDuration) {
        OffsetDateTime nowTs = OffsetDateTime.ofInstant(now, ZoneOffset.UTC);
        OffsetDateTime leaseUntil = OffsetDateTime.ofInstant(now.plus(leaseDuration), ZoneOffset.UTC);
        return dsl.fetchOptional("""
                update system_update_state
                   set check_lease_until = cast(? as timestamptz),
                       updated_at = cast(? as timestamptz)
                 where id = 1
                   and auto_check_enabled = true
                   and (last_checked_at is null
                        or last_checked_at <= cast(? as timestamptz) - make_interval(hours => check_interval_hours))
                   and (rate_limit_reset_at is null or rate_limit_reset_at <= cast(? as timestamptz))
                   and (check_lease_until is null or check_lease_until <= cast(? as timestamptz))
                returning channel, last_etag
                """, leaseUntil, nowTs, nowTs, nowTs, nowTs)
                .map(row -> new AutoCheckClaim(
                        UpdateChannel.valueOf(row.get("channel", String.class)),
                        row.get("last_etag", String.class)
                ));
    }

    public void releaseAutoCheckLease() {
        dsl.execute("update system_update_state set check_lease_until = null, updated_at = now() where id = 1");
    }

    public SystemUpdateStateRecord recordCheckNotModified(
            OffsetDateTime checkedAt,
            CheckStatus status,
            String etag) {
        return recordCheckNotModified(null, checkedAt, status, etag);
    }

    public SystemUpdateStateRecord recordCheckNotModified(
            UpdateChannel expectedChannel,
            OffsetDateTime checkedAt,
            CheckStatus status,
            String etag) {
        ensureStateRowExists();
        int updated = executeStateUpdateWithChannelGuard(expectedChannel, """
                update system_update_state
                   set last_checked_at = cast(? as timestamptz),
                       check_lease_until = null,
                       last_check_status = ?,
                       last_error_code = null,
                       last_error_detail = null,
                       rate_limit_reset_at = null,
                       last_etag = ?,
                       updated_at = now()
                 where id = 1
                """, checkedAt, status.name(), boundEtag(etag));
        if (updated == 0) {
            releaseAutoCheckLease();
        }
        return ensureAndGetState();
    }

    public SystemUpdateStateRecord recordCheckRelease(
            OffsetDateTime checkedAt,
            CheckStatus status,
            String etag,
            GitHubReleaseClient.RemoteRelease release) {
        return recordCheckRelease(null, checkedAt, status, etag, release);
    }

    public SystemUpdateStateRecord recordCheckRelease(
            UpdateChannel expectedChannel,
            OffsetDateTime checkedAt,
            CheckStatus status,
            String etag,
            GitHubReleaseClient.RemoteRelease release) {
        ensureStateRowExists();
        String boundedEtag = boundEtag(etag);
        int updated;
        if (release == null) {
            updated = executeStateUpdateWithChannelGuard(expectedChannel, """
                    update system_update_state
                       set last_checked_at = cast(? as timestamptz),
                           check_lease_until = null,
                           last_check_status = ?,
                           last_error_code = null,
                           last_error_detail = null,
                           rate_limit_reset_at = null,
                           last_etag = ?,
                           latest_tag = null,
                           latest_version = null,
                           latest_name = null,
                           latest_notes = null,
                           latest_html_url = null,
                           latest_prerelease = false,
                           latest_published_at = null,
                           updated_at = now()
                     where id = 1
                    """, checkedAt, status.name(), boundedEtag);
        } else {
            updated = executeStateUpdateWithChannelGuard(expectedChannel, """
                    update system_update_state
                       set last_checked_at = cast(? as timestamptz),
                           check_lease_until = null,
                           last_check_status = ?,
                           last_error_code = null,
                           last_error_detail = null,
                           rate_limit_reset_at = null,
                           last_etag = ?,
                           latest_tag = ?,
                           latest_version = ?,
                           latest_name = ?,
                           latest_notes = ?,
                           latest_html_url = ?,
                           latest_prerelease = ?,
                           latest_published_at = cast(? as timestamptz),
                           updated_at = now()
                     where id = 1
                    """,
                    checkedAt,
                    status.name(),
                    boundedEtag,
                    truncate(release.tagName(), MAX_TAG_LENGTH),
                    truncate(release.version().normalized(), MAX_TAG_LENGTH),
                    truncate(release.name(), 240),
                    release.body(),
                    release.htmlUrl(),
                    release.prerelease(),
                    release.publishedAt());
        }
        if (updated == 0) {
            releaseAutoCheckLease();
        }
        return ensureAndGetState();
    }

    public SystemUpdateStateRecord recordCheckError(
            OffsetDateTime checkedAt,
            CheckStatus status,
            String errorCode,
            String errorDetail,
            OffsetDateTime rateLimitResetAt) {
        return recordCheckError(null, checkedAt, status, errorCode, errorDetail, rateLimitResetAt);
    }

    public SystemUpdateStateRecord recordCheckError(
            UpdateChannel expectedChannel,
            OffsetDateTime checkedAt,
            CheckStatus status,
            String errorCode,
            String errorDetail,
            OffsetDateTime rateLimitResetAt) {
        ensureStateRowExists();
        int updated = executeStateUpdateWithChannelGuard(expectedChannel, """
                update system_update_state
                   set last_checked_at = cast(? as timestamptz),
                       check_lease_until = null,
                       last_check_status = ?,
                       last_error_code = ?,
                       last_error_detail = ?,
                       rate_limit_reset_at = cast(? as timestamptz),
                       updated_at = now()
                 where id = 1
                """,
                checkedAt,
                status.name(),
                truncate(errorCode, 64),
                errorDetail,
                rateLimitResetAt);
        if (updated == 0) {
            releaseAutoCheckLease();
        }
        return ensureAndGetState();
    }

    private int executeStateUpdateWithChannelGuard(
            UpdateChannel expectedChannel,
            String baseSqlEndingWithWhereId,
            Object... baseArgs) {
        if (expectedChannel == null) {
            return dsl.execute(baseSqlEndingWithWhereId, baseArgs);
        }
        Object[] argsWithChannel = new Object[baseArgs.length + 1];
        System.arraycopy(baseArgs, 0, argsWithChannel, 0, baseArgs.length);
        argsWithChannel[baseArgs.length] = expectedChannel.name();
        return dsl.execute(baseSqlEndingWithWhereId + " and channel = ?", argsWithChannel);
    }

    public void markUpToDateIfMatchesTarget(String targetTag) {
        dsl.execute("""
                update system_update_state
                   set last_check_status = 'UP_TO_DATE',
                       updated_at = now()
                 where id = 1
                   and latest_tag = ?
                   and last_check_status = 'UPDATE_AVAILABLE'
                """, truncate(targetTag, MAX_TAG_LENGTH));
    }

    public UpgradeJobView createActiveJob(
            String targetTag,
            String targetVersion,
            String fromVersion,
            UpdateChannel channel,
            UpgradeStrategy strategy,
            String message,
            List<ManualUpgradeStep> manualSteps,
            UUID requestedBy) {
        UUID id = UUID.randomUUID();
        try {
            Record record = dsl.fetchOne("""
                    insert into system_upgrade_jobs(
                        id, target_tag, target_version, from_version, channel, strategy,
                        status, stage, progress_percent, message, manual_steps, requested_by
                    ) values (?, ?, ?, ?, ?, ?, 'PENDING', 'PENDING', 0, ?, ?::jsonb, ?)
                    returning id, target_tag, target_version, from_version, channel, strategy, status, stage,
                              progress_percent, message, error_code, error_detail,
                              manual_steps::text as manual_steps_text,
                              requested_by, started_at, completed_at, updated_at
                    """,
                    id,
                    truncate(targetTag, MAX_TAG_LENGTH),
                    truncate(targetVersion, MAX_TAG_LENGTH),
                    truncate(fromVersion, MAX_TAG_LENGTH),
                    channel.name(),
                    strategy.name(),
                    message,
                    serializeSteps(manualSteps),
                    requestedBy);
            return mapJob(record);
        } catch (DataAccessException ex) {
            if ("23505".equals(ex.sqlState())) {
                throw ApiException.localizedConflict("UPGRADE_ALREADY_IN_PROGRESS", "error.updates.already_in_progress");
            }
            throw ex;
        }
    }

    public UpgradeJobView recordBlockedJob(
            String targetTag,
            String targetVersion,
            String fromVersion,
            UpdateChannel channel,
            String errorCode,
            String message,
            List<ManualUpgradeStep> manualSteps,
            UUID requestedBy) {
        UUID id = UUID.randomUUID();
        Record record = dsl.fetchOne("""
                insert into system_upgrade_jobs(
                    id, target_tag, target_version, from_version, channel, strategy,
                    status, stage, progress_percent, message, error_code, manual_steps,
                    requested_by, completed_at
                ) values (?, ?, ?, ?, ?, 'RESTRICTED', 'BLOCKED', 'BLOCKED', 0, ?, ?, ?::jsonb, ?, now())
                returning id, target_tag, target_version, from_version, channel, strategy, status, stage,
                          progress_percent, message, error_code, error_detail,
                          manual_steps::text as manual_steps_text,
                          requested_by, started_at, completed_at, updated_at
                """,
                id,
                truncate(targetTag, MAX_TAG_LENGTH),
                truncate(targetVersion, MAX_TAG_LENGTH),
                truncate(fromVersion, MAX_TAG_LENGTH),
                channel.name(),
                message,
                truncate(errorCode, 64),
                serializeSteps(manualSteps),
                requestedBy);
        return mapJob(record);
    }

    public boolean updateJobProgress(
            UUID jobId,
            UpgradeJobStatus status,
            String stage,
            int progressPercent,
            String message) {
        return dsl.execute("""
                update system_upgrade_jobs
                   set status = ?,
                       stage = ?,
                       progress_percent = ?,
                       message = ?,
                       updated_at = now()
                 where id = ?
                   and status in ('PENDING', 'CHECKING', 'PULLING', 'APPLYING', 'RESTARTING')
                """, status.name(), stage, progressPercent, message, jobId) == 1;
    }

    public boolean completeJob(
            UUID jobId,
            UpgradeJobStatus status,
            String stage,
            int progressPercent,
            String message,
            String errorCode,
            String errorDetail,
            List<ManualUpgradeStep> manualSteps) {
        if (manualSteps == null) {
            return dsl.execute("""
                    update system_upgrade_jobs
                       set status = ?,
                           stage = ?,
                           progress_percent = ?,
                           message = ?,
                           error_code = ?,
                           error_detail = ?,
                           completed_at = now(),
                           updated_at = now()
                     where id = ?
                    """, status.name(), stage, progressPercent, message, truncate(errorCode, 64), errorDetail, jobId) == 1;
        }
        return dsl.execute("""
                update system_upgrade_jobs
                   set status = ?,
                       stage = ?,
                       progress_percent = ?,
                       message = ?,
                       error_code = ?,
                       error_detail = ?,
                       manual_steps = ?::jsonb,
                       completed_at = now(),
                       updated_at = now()
                 where id = ?
                """,
                status.name(),
                stage,
                progressPercent,
                message,
                truncate(errorCode, 64),
                errorDetail,
                serializeSteps(manualSteps),
                jobId) == 1;
    }

    public boolean transitionInFlightToSucceeded(UUID jobId, String message) {
        return dsl.execute("""
                update system_upgrade_jobs
                   set status = 'SUCCEEDED',
                       stage = 'SUCCEEDED',
                       progress_percent = 100,
                       message = ?,
                       completed_at = now(),
                       updated_at = now()
                 where id = ?
                   and status in ('APPLYING', 'RESTARTING')
                """, message, jobId) == 1;
    }

    public Optional<UpgradeJobView> findJob(UUID jobId) {
        return dsl.fetchOptional(SELECT_JOB + " where id = ?", jobId).map(this::mapJob);
    }

    public Optional<UpgradeJobView> findActiveJob() {
        return dsl.fetchOptional(
                SELECT_JOB
                        + " where status in ('PENDING', 'CHECKING', 'PULLING', 'APPLYING', 'RESTARTING')"
                        + " order by started_at desc, id desc limit 1"
        ).map(this::mapJob);
    }

    public Optional<UpgradeJobView> findLatestJob() {
        return dsl.fetchOptional(
                SELECT_JOB + " order by started_at desc, id desc limit 1"
        ).map(this::mapJob);
    }

    private void ensureStateRowExists() {
        dsl.execute("insert into system_update_state(id) values (1) on conflict (id) do nothing");
    }

    private Optional<SystemUpdateStateRecord> findState() {
        return dsl.fetchOptional("""
                select auto_check_enabled, channel, check_interval_hours, last_checked_at, check_lease_until,
                       last_check_status, last_error_code, last_error_detail, rate_limit_reset_at,
                       last_etag, latest_tag, latest_version, latest_name, latest_notes, latest_html_url,
                       latest_prerelease, latest_published_at, dismissed_tag, updated_by, updated_at
                  from system_update_state
                 where id = 1
                """).map(row -> new SystemUpdateStateRecord(
                Boolean.TRUE.equals(row.get("auto_check_enabled", Boolean.class)),
                UpdateChannel.valueOf(row.get("channel", String.class)),
                row.get("check_interval_hours", Integer.class),
                row.get("last_checked_at", OffsetDateTime.class),
                row.get("check_lease_until", OffsetDateTime.class),
                CheckStatus.valueOf(row.get("last_check_status", String.class)),
                row.get("last_error_code", String.class),
                row.get("last_error_detail", String.class),
                row.get("rate_limit_reset_at", OffsetDateTime.class),
                row.get("last_etag", String.class),
                row.get("latest_tag", String.class),
                row.get("latest_version", String.class),
                row.get("latest_name", String.class),
                row.get("latest_notes", String.class),
                row.get("latest_html_url", String.class),
                Boolean.TRUE.equals(row.get("latest_prerelease", Boolean.class)),
                row.get("latest_published_at", OffsetDateTime.class),
                row.get("dismissed_tag", String.class),
                row.get("updated_by", UUID.class),
                row.get("updated_at", OffsetDateTime.class)
        ));
    }

    private UpgradeJobView mapJob(Record row) {
        return new UpgradeJobView(
                row.get("id", UUID.class),
                row.get("target_tag", String.class),
                row.get("target_version", String.class),
                row.get("from_version", String.class),
                UpdateChannel.valueOf(row.get("channel", String.class)),
                UpgradeStrategy.valueOf(row.get("strategy", String.class)),
                UpgradeJobStatus.valueOf(row.get("status", String.class)),
                row.get("stage", String.class),
                row.get("progress_percent", Integer.class),
                row.get("message", String.class),
                row.get("error_code", String.class),
                row.get("error_detail", String.class),
                deserializeSteps(row.get("manual_steps_text", String.class)),
                row.get("requested_by", UUID.class),
                row.get("started_at", OffsetDateTime.class),
                row.get("completed_at", OffsetDateTime.class),
                row.get("updated_at", OffsetDateTime.class)
        );
    }

    private String serializeSteps(List<ManualUpgradeStep> steps) {
        try {
            return json.writeValueAsString(steps == null ? List.of() : steps);
        } catch (JacksonException ex) {
            return "[]";
        }
    }

    private List<ManualUpgradeStep> deserializeSteps(String raw) {
        if (raw == null || raw.isBlank()) {
            return List.of();
        }
        try {
            List<ManualUpgradeStep> parsed = json.readValue(raw, MANUAL_STEPS_TYPE);
            return parsed == null ? List.of() : List.copyOf(parsed);
        } catch (JacksonException ex) {
            return List.of();
        }
    }

    private static String boundEtag(String etag) {
        if (etag == null || etag.isBlank() || etag.length() > MAX_ETAG_LENGTH) {
            return null;
        }
        return etag;
    }

    private static String truncate(String value, int maxLength) {
        if (value == null) {
            return null;
        }
        return value.length() <= maxLength ? value : value.substring(0, maxLength);
    }
}
