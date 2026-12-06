package com.elexvx.humite.updates;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeStrategy;
import java.time.Duration;
import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.context.event.ContextClosedEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

/**
 * Default asynchronous upgrade executor supporting SIMULATED, LOCAL_COMMAND, and DOCKER_SOCKET strategies
 * with mandatory preflight capability verification and safe RESTRICTED abort.
 */
@Component
public class DefaultUpgradeExecutor implements UpgradeExecutor {
    private static final Logger LOG = LoggerFactory.getLogger(DefaultUpgradeExecutor.class);
    private static final Pattern SAFE_TAG_PATTERN = Pattern.compile(
            "^[vV]?[0-9]+\\.[0-9]+\\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\\+[0-9A-Za-z.-]+)?$");
    private static final int MAX_TAG_LENGTH = 100;
    private static final Duration DEFAULT_COMMAND_TIMEOUT = Duration.ofMinutes(10);
    private static final Duration DEFAULT_STEP_PAUSE = Duration.ofMillis(50);

    private final Executor executor;
    private final SystemUpdateRepository repository;
    private final UpdateEnvironmentDetector detector;
    private final AuditService audit;
    private final HumiteMessages messages;
    private final StepPause stepPause;
    private final LocalCommandUpgradeRunner localCommandRunner;
    private final DockerSocketUpgradeRunner dockerSocketRunner;
    private final AtomicBoolean shuttingDown = new AtomicBoolean(false);

    @FunctionalInterface
    interface StepPause {
        void pause(Duration duration) throws InterruptedException;
    }

    @FunctionalInterface
    interface HostnameSupplier {
        String currentHostname();
    }

    @Autowired
    public DefaultUpgradeExecutor(
            @Qualifier("systemUpgradeExecutor") Executor executor,
            HumiteProperties properties,
            SystemUpdateRepository repository,
            UpdateEnvironmentDetector detector,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json) {
        this(
                executor,
                properties,
                repository,
                detector,
                audit,
                messages,
                json,
                new UnixSocketDockerClient(),
                duration -> Thread.sleep(duration.toMillis()),
                () -> System.getenv("HOSTNAME")
        );
    }

    DefaultUpgradeExecutor(
            Executor executor,
            HumiteProperties properties,
            SystemUpdateRepository repository,
            UpdateEnvironmentDetector detector,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json,
            UnixSocketDockerClient dockerClient,
            StepPause stepPause,
            HostnameSupplier hostnameSupplier) {
        this(
                executor,
                properties,
                repository,
                detector,
                audit,
                messages,
                json,
                dockerClient,
                stepPause,
                hostnameSupplier,
                DEFAULT_COMMAND_TIMEOUT
        );
    }

    DefaultUpgradeExecutor(
            Executor executor,
            HumiteProperties properties,
            SystemUpdateRepository repository,
            UpdateEnvironmentDetector detector,
            AuditService audit,
            HumiteMessages messages,
            ObjectMapper json,
            UnixSocketDockerClient dockerClient,
            StepPause stepPause,
            HostnameSupplier hostnameSupplier,
            Duration commandTimeout) {
        this.executor = executor;
        this.repository = repository;
        this.detector = detector;
        this.audit = audit;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.stepPause = stepPause == null ? duration -> Thread.sleep(duration.toMillis()) : stepPause;
        Duration effectiveTimeout = commandTimeout == null || commandTimeout.isZero() || commandTimeout.isNegative()
                ? DEFAULT_COMMAND_TIMEOUT
                : commandTimeout;
        UnixSocketDockerClient effectiveDockerClient = dockerClient == null ? new UnixSocketDockerClient() : dockerClient;
        HostnameSupplier effectiveHostname = hostnameSupplier == null
                ? () -> System.getenv("HOSTNAME")
                : hostnameSupplier;
        this.localCommandRunner = new LocalCommandUpgradeRunner(properties, this.messages, effectiveTimeout);
        this.dockerSocketRunner = new DockerSocketUpgradeRunner(
                properties, this.messages, json, effectiveDockerClient, effectiveHostname, this.stepPause);
    }

    @EventListener(ContextClosedEvent.class)
    void onContextClosed() {
        shuttingDown.set(true);
    }

    void markShuttingDown() {
        shuttingDown.set(true);
    }

    @Override
    public void executeAsync(UpgradeJobView job, UpgradeCapability capability) {
        executor.execute(() -> runJob(job, capability));
    }

    void runJob(UpgradeJobView job, UpgradeCapability initialCapability) {
        UpgradeProgressTracker tracker = new UpgradeProgressTracker(
                repository, job.id(), job.status(), job.progressPercent());
        try {
            UpgradeCapability rechecked = detector.detect(job.targetTag());
            if (!rechecked.supported() || job.strategy() == UpgradeStrategy.RESTRICTED
                    || !matchesStrategy(job.strategy(), rechecked.mode())) {
                recordRestrictedAbort(job, rechecked);
                return;
            }

            switch (job.strategy()) {
                case SIMULATED -> executeSimulated(job, tracker);
                case LOCAL_COMMAND -> {
                    localCommandRunner.execute(job, tracker);
                    completeSucceeded(job);
                }
                case DOCKER_SOCKET -> dockerSocketRunner.execute(job, tracker);
                case RESTRICTED -> repository.completeJob(
                        job.id(),
                        UpgradeJobStatus.BLOCKED,
                        "BLOCKED",
                        0,
                        rechecked.reasonMessage(),
                        rechecked.reasonCode(),
                        rechecked.reasonMessage(),
                        rechecked.manualSteps()
                );
            }
        } catch (UpgradeFailureException ex) {
            failJob(job, ex.progressPercent(), ex.errorCode(), ex.getMessage());
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            if (isShuttingDown()
                    && job.strategy() == UpgradeStrategy.LOCAL_COMMAND
                    && (tracker.status() == UpgradeJobStatus.APPLYING
                    || tracker.status() == UpgradeJobStatus.RESTARTING)) {
                LOG.info("Preserving active LOCAL_COMMAND upgrade jobId={} at stage={} ({}%) across shutdown",
                        job.id(), tracker.status(), tracker.progressPercent());
                return;
            }
            failJob(job, tracker.progressPercent(), "UPGRADE_INTERRUPTED",
                    messages.get("updates.upgrade.error.interrupted"));
        } catch (Exception ex) {
            LOG.warn("Unexpected system upgrade failure jobId={}", job.id(), ex);
            failJob(job, tracker.progressPercent(), "UPGRADE_UNEXPECTED_ERROR", safeErrorDetail(ex.getMessage()));
        }
    }

    static String requireSafeReleaseTag(String rawTag, HumiteMessages messages) {
        String tag = rawTag == null ? "" : rawTag.strip();
        if (!isSafeReleaseTag(tag)) {
            throw new UpgradeFailureException(0, "INVALID_RELEASE_TAG",
                    messages.get("error.updates.invalid_release_tag"));
        }
        return tag;
    }

    private void executeSimulated(UpgradeJobView job, UpgradeProgressTracker tracker) throws InterruptedException {
        tracker.advance(UpgradeJobStatus.CHECKING, "CHECKING", 15,
                messages.get("updates.upgrade.stage.checking"));
        stepPause.pause(DEFAULT_STEP_PAUSE);

        tracker.advance(UpgradeJobStatus.PULLING, "PULLING", 45,
                messages.get("updates.upgrade.stage.pulling", job.targetTag()));
        stepPause.pause(DEFAULT_STEP_PAUSE);

        tracker.advance(UpgradeJobStatus.APPLYING, "APPLYING", 75,
                messages.get("updates.upgrade.stage.applying", job.targetTag()));
        stepPause.pause(DEFAULT_STEP_PAUSE);

        tracker.advance(UpgradeJobStatus.RESTARTING, "RESTARTING", 95,
                messages.get("updates.upgrade.stage.restarting", job.targetTag()));
        stepPause.pause(DEFAULT_STEP_PAUSE);

        completeSucceeded(job);
    }

    private void completeSucceeded(UpgradeJobView job) {
        repository.completeJob(job.id(), UpgradeJobStatus.SUCCEEDED, "SUCCEEDED", 100,
                messages.get("updates.upgrade.stage.succeeded", job.targetVersion()), null, null, null);
        repository.markUpToDateIfMatchesTarget(job.targetTag());
        audit.record(job.requestedBy(), "SYSTEM_UPGRADE_COMPLETED", "SYSTEM_UPDATE", job.id().toString(),
                null, null, job.fromVersion(), job.targetVersion(), "SUCCEEDED", "{}");
    }

    private void recordRestrictedAbort(UpgradeJobView job, UpgradeCapability rechecked) {
        String reason = rechecked.reasonMessage() == null
                ? messages.get("updates.capability.disabled")
                : rechecked.reasonMessage();
        String code = rechecked.reasonCode() == null ? "UPGRADE_ENVIRONMENT_RESTRICTED" : rechecked.reasonCode();
        repository.completeJob(
                job.id(),
                UpgradeJobStatus.BLOCKED,
                "BLOCKED",
                0,
                reason,
                code,
                reason,
                rechecked.manualSteps()
        );
        audit.record(job.requestedBy(), "SYSTEM_UPGRADE_BLOCKED", "SYSTEM_UPDATE", job.id().toString(),
                null, null, job.fromVersion(), job.targetVersion(), "BLOCKED", "{}");
    }

    private boolean isShuttingDown() {
        if (shuttingDown.get()) {
            return true;
        }
        if (executor instanceof ThreadPoolTaskExecutor taskExecutor) {
            try {
                return taskExecutor.getThreadPoolExecutor().isShutdown();
            } catch (IllegalStateException ignored) {
                return false;
            }
        }
        return false;
    }

    private void failJob(UpgradeJobView job, int progressPercent, String errorCode, String errorDetail) {
        repository.completeJob(
                job.id(),
                UpgradeJobStatus.FAILED,
                "FAILED",
                progressPercent,
                messages.get("updates.upgrade.stage.failed"),
                errorCode,
                safeErrorDetail(errorDetail),
                null
        );
        audit.record(job.requestedBy(), "SYSTEM_UPGRADE_FAILED", "SYSTEM_UPDATE", job.id().toString(),
                null, null, job.fromVersion(), job.targetVersion(), "FAILED", "{}");
    }

    private static boolean isSafeReleaseTag(String tag) {
        return tag != null
                && !tag.isEmpty()
                && tag.length() <= MAX_TAG_LENGTH
                && SAFE_TAG_PATTERN.matcher(tag).matches()
                && SemVer.tryParse(tag).isPresent();
    }

    private static boolean matchesStrategy(UpgradeStrategy strategy, String capabilityMode) {
        return switch (strategy) {
            case DOCKER_SOCKET -> UpdateEnvironmentDetector.MODE_DOCKER_SOCKET.equals(capabilityMode);
            case LOCAL_COMMAND -> UpdateEnvironmentDetector.MODE_LOCAL_COMMAND.equals(capabilityMode);
            case SIMULATED -> UpdateEnvironmentDetector.MODE_SIMULATED.equals(capabilityMode);
            case RESTRICTED -> false;
        };
    }

    private String safeErrorDetail(String raw) {
        if (raw == null || raw.isBlank()) {
            return messages.get("updates.upgrade.error.failed_generic");
        }
        return raw.length() > 1000 ? raw.substring(0, 1000) : raw;
    }
}
