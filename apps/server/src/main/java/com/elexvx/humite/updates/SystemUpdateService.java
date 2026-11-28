package com.elexvx.humite.updates;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchOutcome;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchStatus;
import com.elexvx.humite.updates.GitHubReleaseClient.RemoteRelease;
import com.elexvx.humite.updates.SystemUpdateModels.AutoCheckClaim;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStateView;
import com.elexvx.humite.updates.SystemUpdateModels.CheckStatus;
import com.elexvx.humite.updates.SystemUpdateModels.ReleaseSummaryView;
import com.elexvx.humite.updates.SystemUpdateModels.SettingsUpdateCommand;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStateRecord;
import com.elexvx.humite.updates.SystemUpdateModels.SystemUpdateStatusView;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateSettingsView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import com.elexvx.humite.users.HumiteUser;
import java.time.Clock;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.env.Environment;
import org.springframework.core.env.Profiles;
import org.springframework.stereotype.Service;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

/**
 * Coordinates system update status projection, settings management, GitHub release checking,
 * upgrade triggering, and startup reconciliation.
 */
@Service
public class SystemUpdateService {
    private static final int MIN_INTERVAL_HOURS = 1;
    private static final int MAX_INTERVAL_HOURS = 168;
    private static final int MAX_TAG_LENGTH = 100;
    private static final Duration AUTO_CHECK_LEASE = Duration.ofMinutes(2);

    private final SystemUpdateRepository repository;
    private final AppVersionProvider versionProvider;
    private final GitHubReleaseClient releaseClient;
    private final UpdateEnvironmentDetector environmentDetector;
    private final UpgradeExecutor upgradeExecutor;
    private final AuditService audit;
    private final HumiteMessages messages;
    private final SystemUpdateJobLocalizer jobLocalizer;
    private final ObjectMapper json;
    private final Clock clock;
    private final Environment environment;
    private final AtomicLong settingsGeneration = new AtomicLong(0);
    private final Object checkLock = new Object();

    private enum CheckTrigger {
        MANUAL,
        SCHEDULED
    }

    private record ValidatedUpgradeTarget(
            SystemUpdateStateRecord state,
            ReleaseSummaryView release,
            String currentVersion) {}

    @Autowired
    public SystemUpdateService(
            SystemUpdateRepository repository,
            AppVersionProvider versionProvider,
            GitHubReleaseClient releaseClient,
            UpdateEnvironmentDetector environmentDetector,
            UpgradeExecutor upgradeExecutor,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json,
            ObjectProvider<Environment> environmentProvider) {
        this(
                repository,
                versionProvider,
                releaseClient,
                environmentDetector,
                upgradeExecutor,
                audit,
                messages,
                json,
                Clock.systemUTC(),
                environmentProvider == null ? null : environmentProvider.getIfAvailable()
        );
    }

    SystemUpdateService(
            SystemUpdateRepository repository,
            AppVersionProvider versionProvider,
            GitHubReleaseClient releaseClient,
            UpdateEnvironmentDetector environmentDetector,
            UpgradeExecutor upgradeExecutor,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json,
            Clock clock) {
        this(
                repository,
                versionProvider,
                releaseClient,
                environmentDetector,
                upgradeExecutor,
                audit,
                messages,
                json,
                clock,
                null
        );
    }

    SystemUpdateService(
            SystemUpdateRepository repository,
            AppVersionProvider versionProvider,
            GitHubReleaseClient releaseClient,
            UpdateEnvironmentDetector environmentDetector,
            UpgradeExecutor upgradeExecutor,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json,
            Clock clock,
            Environment environment) {
        this.repository = repository;
        this.versionProvider = versionProvider;
        this.releaseClient = releaseClient;
        this.environmentDetector = environmentDetector;
        this.upgradeExecutor = upgradeExecutor;
        this.audit = audit;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.jobLocalizer = new SystemUpdateJobLocalizer(this.messages, this.versionProvider);
        this.json = json;
        this.clock = clock == null ? Clock.systemUTC() : clock;
        this.environment = environment;
    }

    public SystemUpdateStatusView status() {
        SystemUpdateStateRecord state = repository.ensureAndGetState();
        return projectStatus(state);
    }

    public SystemUpdateStatusView updateSettings(SettingsUpdateCommand input, HumiteUser actor) {
        SystemUpdateStateRecord current = repository.ensureAndGetState();
        boolean autoCheckEnabled = input != null && input.autoCheckEnabled() != null
                ? input.autoCheckEnabled()
                : current.autoCheckEnabled();

        UpdateChannel nextChannel = current.channel();
        if (input != null && input.channel() != null) {
            nextChannel = UpdateChannel.tryParse(input.channel())
                    .orElseThrow(() -> ApiException.localizedBadRequest(
                            "INVALID_UPDATE_CHANNEL", "error.updates.invalid_channel"));
        }

        int intervalHours = current.checkIntervalHours();
        if (input != null && input.checkIntervalHours() != null) {
            int candidate = input.checkIntervalHours();
            if (candidate < MIN_INTERVAL_HOURS || candidate > MAX_INTERVAL_HOURS) {
                throw ApiException.localizedBadRequest(
                        "INVALID_CHECK_INTERVAL", "error.updates.invalid_interval");
            }
            intervalHours = candidate;
        }

        boolean channelChanged = nextChannel != current.channel();
        boolean cachedIsPrerelease = isEffectivePrerelease(current);
        boolean clearCachedRelease = nextChannel == UpdateChannel.STABLE && cachedIsPrerelease;
        UUID actorId = actor == null ? null : actor.id();

        if (channelChanged) {
            settingsGeneration.incrementAndGet();
        }
        SystemUpdateStateRecord updated = repository.updateSettings(
                autoCheckEnabled,
                nextChannel,
                intervalHours,
                channelChanged,
                clearCachedRelease,
                actorId
        );

        Map<String, Object> detail = new LinkedHashMap<>();
        detail.put("autoCheckEnabled", updated.autoCheckEnabled());
        detail.put("channel", updated.channel().name());
        detail.put("checkIntervalHours", updated.checkIntervalHours());
        audit.record(
                actorId,
                "SYSTEM_UPDATE_SETTINGS_CHANGED",
                "SYSTEM_UPDATE",
                "1",
                null,
                null,
                null,
                null,
                "SUCCEEDED",
                toJson(detail)
        );
        return projectStatus(updated);
    }

    public SystemUpdateStatusView checkNow(HumiteUser actor) {
        synchronized (checkLock) {
            SystemUpdateStateRecord state = repository.ensureAndGetState();
            UUID actorId = actor == null ? null : actor.id();
            SystemUpdateStateRecord updated = performCheck(
                    state.channel(), state.lastEtag(), actorId, CheckTrigger.MANUAL);
            return projectStatus(updated);
        }
    }

    public void runScheduledCheckIfDue() {
        synchronized (checkLock) {
            Optional<AutoCheckClaim> claim = repository.tryClaimAutoCheck(clock.instant(), AUTO_CHECK_LEASE);
            if (claim.isEmpty()) {
                return;
            }
            try {
                performCheck(claim.get().channel(), claim.get().lastEtag(), null, CheckTrigger.SCHEDULED);
            } catch (RuntimeException ex) {
                repository.releaseAutoCheckLease();
                throw ex;
            }
        }
    }

    public SystemUpdateStatusView dismiss(String tagName, HumiteUser actor) {
        if (tagName == null || tagName.isBlank()) {
            throw ApiException.localizedBadRequest("INVALID_RELEASE_TAG", "error.updates.invalid_release_tag");
        }
        String normalizedTag = tagName.strip();
        if (normalizedTag.length() > MAX_TAG_LENGTH || SemVer.tryParse(normalizedTag).isEmpty()) {
            throw ApiException.localizedBadRequest("INVALID_RELEASE_TAG", "error.updates.invalid_release_tag");
        }
        UUID actorId = actor == null ? null : actor.id();
        SystemUpdateStateRecord updated = repository.dismissTag(normalizedTag, actorId);
        audit.record(
                actorId,
                "SYSTEM_UPDATE_DISMISSED",
                "SYSTEM_UPDATE",
                normalizedTag,
                null,
                null,
                null,
                normalizedTag,
                "SUCCEEDED",
                toJson(Map.of("dismissedTag", normalizedTag))
        );
        return projectStatus(updated);
    }

    public UpgradeJobView triggerUpgrade(String requestedTag, HumiteUser actor) {
        ValidatedUpgradeTarget target = validateUpgradeTarget(requestedTag);
        UUID actorId = actor == null ? null : actor.id();
        UpgradeCapability capability = environmentDetector.detect(target.release().tagName());

        if (!capability.supported()) {
            throw recordAndRejectRestrictedUpgrade(target, capability, actorId);
        }
        return dispatchUpgradeJob(target, capability, actorId);
    }

    public Optional<UpgradeJobView> currentUpgrade() {
        Optional<UpgradeJobView> active = repository.findActiveJob();
        if (active.isPresent()) {
            return active.map(jobLocalizer::localizeJob);
        }
        return repository.findLatestJob().map(jobLocalizer::localizeJob);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void reconcileAfterStartup() {
        if (isWorkerOnlyProfile()) {
            return;
        }
        Optional<UpgradeJobView> activeOpt = repository.findActiveJob();
        if (activeOpt.isEmpty()) {
            return;
        }
        UpgradeJobView job = activeOpt.get();
        boolean statusEligible = job.strategy() == UpgradeStrategy.DOCKER_SOCKET
                ? job.status() == UpgradeJobStatus.RESTARTING
                : (job.status() == UpgradeJobStatus.RESTARTING || job.status() == UpgradeJobStatus.APPLYING);
        Optional<SemVer> targetSemVer = SemVer.tryParse(job.targetVersion());
        SemVer runningSemVer = versionProvider.currentSemVer();
        if (statusEligible && targetSemVer.isPresent() && runningSemVer.compareTo(targetSemVer.get()) >= 0) {
            completeReconciledJob(job);
            return;
        }
        failReconciledJob(job, statusEligible);
    }

    private ValidatedUpgradeTarget validateUpgradeTarget(String requestedTag) {
        if (repository.findActiveJob().isPresent()) {
            throw ApiException.localizedConflict("UPGRADE_ALREADY_IN_PROGRESS", "error.updates.already_in_progress");
        }
        SystemUpdateStateRecord state = repository.ensureAndGetState();
        String currentVersion = versionProvider.currentVersion();
        ReleaseSummaryView visibleRelease = visibleRelease(state);
        if (visibleRelease == null || !SemVer.isNewer(visibleRelease.tagName(), currentVersion)) {
            throw ApiException.localizedConflict("UPDATE_NOT_AVAILABLE", "error.updates.update_not_available");
        }
        if (requestedTag != null && !requestedTag.isBlank()
                && !requestedTag.strip().equals(visibleRelease.tagName())) {
            throw ApiException.localizedConflict("UPDATE_NOT_AVAILABLE", "error.updates.update_not_available");
        }
        return new ValidatedUpgradeTarget(state, visibleRelease, currentVersion);
    }

    private ApiException recordAndRejectRestrictedUpgrade(
            ValidatedUpgradeTarget target,
            UpgradeCapability capability,
            UUID actorId) {
        String targetTag = target.release().tagName();
        String targetVersion = target.release().version();
        repository.recordBlockedJob(
                targetTag,
                targetVersion,
                target.currentVersion(),
                target.state().channel(),
                capability.reasonCode(),
                capability.reasonMessage(),
                capability.manualSteps(),
                actorId
        );
        audit.record(
                actorId,
                "SYSTEM_UPGRADE_BLOCKED",
                "SYSTEM_UPDATE",
                targetTag,
                null,
                null,
                target.currentVersion(),
                targetVersion,
                "BLOCKED",
                toJson(Map.of(
                        "reasonCode", capability.reasonCode() == null ? "RESTRICTED" : capability.reasonCode(),
                        "runtime", capability.runtime()
                ))
        );
        Map<String, Object> properties = new LinkedHashMap<>();
        properties.put("reasonCode", capability.reasonCode());
        properties.put("manualSteps", capability.manualSteps());
        return ApiException.localizedConflictWithProperties(
                "UPGRADE_ENVIRONMENT_RESTRICTED",
                properties,
                "error.updates.environment_restricted",
                capability.reasonMessage() == null ? "" : capability.reasonMessage()
        );
    }

    private UpgradeJobView dispatchUpgradeJob(
            ValidatedUpgradeTarget target,
            UpgradeCapability capability,
            UUID actorId) {
        String targetTag = target.release().tagName();
        String targetVersion = target.release().version();
        UpgradeStrategy strategy = mapStrategy(capability.mode());
        UpgradeJobView job = repository.createActiveJob(
                targetTag,
                targetVersion,
                target.currentVersion(),
                target.state().channel(),
                strategy,
                messages.get("updates.upgrade.stage.pending"),
                List.of(),
                actorId
        );
        audit.record(
                actorId,
                "SYSTEM_UPGRADE_STARTED",
                "SYSTEM_UPDATE",
                job.id().toString(),
                null,
                null,
                target.currentVersion(),
                targetVersion,
                "STARTED",
                toJson(Map.of("strategy", strategy.name(), "targetTag", targetTag))
        );
        try {
            upgradeExecutor.executeAsync(job, capability);
        } catch (RuntimeException ex) {
            handleUpgradeDispatchFailure(job, target.currentVersion(), targetVersion, actorId, ex);
            throw ex;
        }
        return job;
    }

    private void handleUpgradeDispatchFailure(
            UpgradeJobView job,
            String currentVersion,
            String targetVersion,
            UUID actorId,
            RuntimeException ex) {
        String detail = ex.getMessage() == null || ex.getMessage().isBlank()
                ? messages.get("updates.upgrade.error.dispatch_failed")
                : ex.getMessage();
        repository.completeJob(
                job.id(),
                UpgradeJobStatus.FAILED,
                "FAILED",
                0,
                messages.get("updates.upgrade.stage.failed"),
                "UPGRADE_DISPATCH_FAILED",
                detail.length() > 1000 ? detail.substring(0, 1000) : detail,
                null
        );
        audit.record(
                actorId,
                "SYSTEM_UPGRADE_FAILED",
                "SYSTEM_UPDATE",
                job.id().toString(),
                null,
                null,
                currentVersion,
                targetVersion,
                "FAILED",
                toJson(Map.of("errorCode", "UPGRADE_DISPATCH_FAILED"))
        );
    }

    private void completeReconciledJob(UpgradeJobView job) {
        boolean transitioned = repository.transitionInFlightToSucceeded(
                job.id(),
                messages.get("updates.upgrade.stage.succeeded", job.targetVersion())
        );
        if (transitioned) {
            repository.markUpToDateIfMatchesTarget(job.targetTag());
            audit.record(
                    job.requestedBy(),
                    "SYSTEM_UPGRADE_COMPLETED",
                    "SYSTEM_UPDATE",
                    job.id().toString(),
                    null,
                    null,
                    job.fromVersion(),
                    job.targetVersion(),
                    "SUCCEEDED",
                    toJson(Map.of("reconciled", true))
            );
        }
    }

    private void failReconciledJob(UpgradeJobView job, boolean statusEligible) {
        String errorCode = statusEligible ? "UPGRADE_RESTART_INCOMPLETE" : "UPGRADE_INTERRUPTED";
        String errorDetail = statusEligible
                ? messages.get("updates.upgrade.error.restart_incomplete",
                        versionProvider.currentVersion(), job.targetVersion())
                : messages.get("updates.upgrade.error.interrupted_at_stage", job.status().name());
        boolean failed = repository.completeJob(
                job.id(),
                UpgradeJobStatus.FAILED,
                "FAILED",
                job.progressPercent(),
                messages.get("updates.upgrade.stage.failed"),
                errorCode,
                errorDetail,
                null
        );
        if (failed) {
            audit.record(
                    job.requestedBy(),
                    "SYSTEM_UPGRADE_FAILED",
                    "SYSTEM_UPDATE",
                    job.id().toString(),
                    null,
                    null,
                    job.fromVersion(),
                    job.targetVersion(),
                    "FAILED",
                    toJson(Map.of("reconciled", true, "errorCode", errorCode))
            );
        }
    }

    private SystemUpdateStateRecord performCheck(
            UpdateChannel channel,
            String previousEtag,
            UUID actorId,
            CheckTrigger trigger) {
        OffsetDateTime checkedAt = OffsetDateTime.ofInstant(clock.instant(), ZoneOffset.UTC);
        String currentVersion = versionProvider.currentVersion();
        long generationBefore = settingsGeneration.get();
        FetchOutcome outcome = releaseClient.fetchLatest(channel, previousEtag);

        SystemUpdateStateRecord currentAfterFetch = repository.ensureAndGetState();
        if (settingsGeneration.get() != generationBefore
                || (currentAfterFetch != null && currentAfterFetch.channel() != channel)) {
            if (trigger == CheckTrigger.SCHEDULED) {
                repository.releaseAutoCheckLease();
            }
            return currentAfterFetch != null ? currentAfterFetch : repository.ensureAndGetState();
        }

        SystemUpdateStateRecord updated;
        String auditOutcome;
        if (outcome.status() == FetchStatus.NOT_MODIFIED) {
            ReleaseSummaryView visible = visibleRelease(currentAfterFetch);
            CheckStatus status = visible != null && SemVer.isNewer(visible.tagName(), currentVersion)
                    ? CheckStatus.UPDATE_AVAILABLE
                    : CheckStatus.UP_TO_DATE;
            updated = repository.recordCheckNotModified(channel, checkedAt, status, outcome.etag());
            auditOutcome = "SUCCEEDED";
        } else if (outcome.status() == FetchStatus.OK) {
            RemoteRelease release = outcome.latestRelease();
            CheckStatus status = release != null && SemVer.isNewer(release.tagName(), currentVersion)
                    ? CheckStatus.UPDATE_AVAILABLE
                    : CheckStatus.UP_TO_DATE;
            updated = repository.recordCheckRelease(channel, checkedAt, status, outcome.etag(), release);
            auditOutcome = "SUCCEEDED";
        } else {
            CheckStatus errorStatus = mapCheckErrorStatus(outcome.status());
            String rawDetail = (outcome.errorDetail() != null && !outcome.errorDetail().isBlank())
                    ? outcome.errorDetail()
                    : errorStatus.name();
            updated = repository.recordCheckError(
                    channel,
                    checkedAt,
                    errorStatus,
                    outcome.errorCode(),
                    rawDetail,
                    outcome.rateLimitResetAt()
            );
            auditOutcome = "FAILED";
        }

        Map<String, Object> auditDetail = new LinkedHashMap<>();
        auditDetail.put("source", trigger.name());
        auditDetail.put("channel", channel.name());
        auditDetail.put("status", updated.lastCheckStatus().name());
        if (updated.lastErrorCode() != null) {
            auditDetail.put("errorCode", updated.lastErrorCode());
        }
        audit.record(
                actorId,
                "SYSTEM_UPDATE_CHECKED",
                "SYSTEM_UPDATE",
                "1",
                null,
                null,
                currentVersion,
                updated.latestTag(),
                auditOutcome,
                toJson(auditDetail)
        );
        return updated;
    }

    private SystemUpdateStatusView projectStatus(SystemUpdateStateRecord state) {
        String currentVersion = versionProvider.currentVersion();
        ReleaseSummaryView visibleRelease = visibleRelease(state);
        boolean updateAvailable = visibleRelease != null && SemVer.isNewer(visibleRelease.tagName(), currentVersion);
        CheckStatus effectiveCheckStatus = state.lastCheckStatus();
        if (effectiveCheckStatus == CheckStatus.UPDATE_AVAILABLE && !updateAvailable) {
            effectiveCheckStatus = CheckStatus.UP_TO_DATE;
        }
        String capabilityTag = visibleRelease == null ? null : visibleRelease.tagName();
        UpgradeCapability capability = environmentDetector.detect(capabilityTag);
        Optional<UpgradeJobView> activeUpgrade = repository.findActiveJob().map(jobLocalizer::localizeJob);
        Optional<UpgradeJobView> latestUpgrade = repository.findLatestJob().map(jobLocalizer::localizeJob);

        return new SystemUpdateStatusView(
                currentVersion,
                new UpdateSettingsView(state.autoCheckEnabled(), state.channel(), state.checkIntervalHours()),
                new CheckStateView(
                        effectiveCheckStatus,
                        state.lastCheckedAt(),
                        state.lastErrorCode(),
                        resolveCheckErrorDetail(
                                effectiveCheckStatus,
                                state.lastErrorCode(),
                                state.lastErrorDetail()),
                        state.rateLimitResetAt()
                ),
                updateAvailable,
                visibleRelease,
                state.dismissedTag(),
                capability,
                activeUpgrade.orElse(null),
                latestUpgrade.orElse(null)
        );
    }

    private static ReleaseSummaryView visibleRelease(SystemUpdateStateRecord state) {
        if (state.latestTag() == null || state.latestTag().isBlank()) {
            return null;
        }
        boolean prerelease = isEffectivePrerelease(state);
        if (state.channel() == UpdateChannel.STABLE && prerelease) {
            return null;
        }
        String version = state.latestVersion() != null && !state.latestVersion().isBlank()
                ? state.latestVersion()
                : SemVer.tryParse(state.latestTag()).map(SemVer::normalized).orElse(state.latestTag());
        return new ReleaseSummaryView(
                state.latestTag(),
                version,
                state.latestName(),
                state.latestNotes(),
                state.latestHtmlUrl(),
                prerelease,
                state.latestPublishedAt()
        );
    }

    private static boolean isEffectivePrerelease(SystemUpdateStateRecord state) {
        if (state.latestPrerelease()) {
            return true;
        }
        return state.latestTag() != null
                && SemVer.tryParse(state.latestTag()).map(SemVer::isPrerelease).orElse(false);
    }

    private static CheckStatus mapCheckErrorStatus(FetchStatus status) {
        return switch (status) {
            case RATE_LIMITED -> CheckStatus.RATE_LIMITED;
            case TIMEOUT -> CheckStatus.TIMEOUT;
            case INVALID_RESPONSE -> CheckStatus.INVALID_RESPONSE;
            case UNAVAILABLE, OK, NOT_MODIFIED -> CheckStatus.UNAVAILABLE;
        };
    }

    private String resolveCheckErrorDetail(CheckStatus status, String errorCode, String storedDetail) {
        if (status == null) {
            return storedDetail;
        }
        return switch (status) {
            case IDLE, UP_TO_DATE, UPDATE_AVAILABLE -> null;
            case RATE_LIMITED -> messages.get("updates.check.github_rate_limited");
            case TIMEOUT -> messages.get("updates.check.github_timeout");
            case INVALID_RESPONSE -> switch (errorCode == null ? "" : errorCode) {
                case "GITHUB_INVALID_JSON" -> messages.get("updates.check.github_invalid_json");
                case "GITHUB_RESPONSE_TOO_LARGE" -> messages.get("updates.check.github_response_too_large");
                default -> messages.get("updates.check.github_invalid_payload");
            };
            case UNAVAILABLE -> {
                if (errorCode != null && errorCode.startsWith("GITHUB_HTTP_")
                        && errorCode.length() > "GITHUB_HTTP_".length()) {
                    yield messages.get(
                            "updates.check.github_http_error",
                            errorCode.substring("GITHUB_HTTP_".length()));
                }
                yield messages.get("updates.check.github_unavailable");
            }
        };
    }

    private static UpgradeStrategy mapStrategy(String mode) {
        return switch (mode) {
            case UpdateEnvironmentDetector.MODE_DOCKER_SOCKET -> UpgradeStrategy.DOCKER_SOCKET;
            case UpdateEnvironmentDetector.MODE_LOCAL_COMMAND -> UpgradeStrategy.LOCAL_COMMAND;
            case UpdateEnvironmentDetector.MODE_SIMULATED -> UpgradeStrategy.SIMULATED;
            default -> UpgradeStrategy.RESTRICTED;
        };
    }

    private boolean isWorkerOnlyProfile() {
        return environment != null
                && environment.acceptsProfiles(Profiles.of("worker"))
                && !environment.acceptsProfiles(Profiles.of("api"));
    }

    private String toJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JacksonException ex) {
            return "{}";
        }
    }
}
