package com.elexvx.humite.updates;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;

/**
 * Domain enums, persistence snapshots, and API projection views for system updates.
 */
public final class SystemUpdateModels {
    private SystemUpdateModels() {
    }

    public enum UpdateChannel {
        STABLE,
        PRERELEASE;

        public static Optional<UpdateChannel> tryParse(String raw) {
            if (raw == null || raw.isBlank()) {
                return Optional.empty();
            }
            String normalized = raw.strip().toUpperCase(Locale.ROOT);
            for (UpdateChannel value : values()) {
                if (value.name().equals(normalized)) {
                    return Optional.of(value);
                }
            }
            return Optional.empty();
        }
    }

    public enum CheckStatus {
        IDLE,
        UP_TO_DATE,
        UPDATE_AVAILABLE,
        RATE_LIMITED,
        TIMEOUT,
        UNAVAILABLE,
        INVALID_RESPONSE
    }

    public enum UpgradeStrategy {
        DOCKER_SOCKET,
        LOCAL_COMMAND,
        SIMULATED,
        RESTRICTED
    }

    public enum UpgradeJobStatus {
        PENDING,
        CHECKING,
        PULLING,
        APPLYING,
        RESTARTING,
        SUCCEEDED,
        FAILED,
        BLOCKED;

        public boolean isActive() {
            return this == PENDING
                    || this == CHECKING
                    || this == PULLING
                    || this == APPLYING
                    || this == RESTARTING;
        }
    }

    public record ManualUpgradeStep(String title, String description, String command) {
    }

    public record UpgradeCapability(
            boolean supported,
            String mode,
            String runtime,
            String reasonCode,
            String reasonMessage,
            List<ManualUpgradeStep> manualSteps) {

        public UpgradeCapability {
            manualSteps = manualSteps == null ? List.of() : List.copyOf(manualSteps);
        }
    }

    public record UpdateSettingsView(
            boolean autoCheckEnabled,
            UpdateChannel channel,
            int checkIntervalHours) {
    }

    public record CheckStateView(
            CheckStatus status,
            OffsetDateTime lastCheckedAt,
            String errorCode,
            String errorDetail,
            OffsetDateTime rateLimitResetAt) {
    }

    public record ReleaseSummaryView(
            String tagName,
            String version,
            String name,
            String body,
            String htmlUrl,
            boolean prerelease,
            OffsetDateTime publishedAt) {
    }

    public record UpgradeJobView(
            UUID id,
            String targetTag,
            String targetVersion,
            String fromVersion,
            UpdateChannel channel,
            UpgradeStrategy strategy,
            UpgradeJobStatus status,
            String stage,
            int progressPercent,
            String message,
            String errorCode,
            String errorDetail,
            List<ManualUpgradeStep> manualSteps,
            UUID requestedBy,
            OffsetDateTime startedAt,
            OffsetDateTime completedAt,
            OffsetDateTime updatedAt) {

        public UpgradeJobView {
            manualSteps = manualSteps == null ? List.of() : List.copyOf(manualSteps);
        }
    }

    public record SystemUpdateStatusView(
            String currentVersion,
            UpdateSettingsView settings,
            CheckStateView checkState,
            boolean updateAvailable,
            ReleaseSummaryView latestRelease,
            String dismissedTag,
            UpgradeCapability upgradeCapability,
            UpgradeJobView activeUpgrade,
            UpgradeJobView latestUpgrade) {
    }

    public record SettingsUpdateCommand(
            Boolean autoCheckEnabled,
            String channel,
            Integer checkIntervalHours) {
    }

    public record AutoCheckClaim(
            UpdateChannel channel,
            String lastEtag) {
    }

    public record SystemUpdateStateRecord(
            boolean autoCheckEnabled,
            UpdateChannel channel,
            int checkIntervalHours,
            OffsetDateTime lastCheckedAt,
            OffsetDateTime checkLeaseUntil,
            CheckStatus lastCheckStatus,
            String lastErrorCode,
            String lastErrorDetail,
            OffsetDateTime rateLimitResetAt,
            String lastEtag,
            String latestTag,
            String latestVersion,
            String latestName,
            String latestNotes,
            String latestHtmlUrl,
            boolean latestPrerelease,
            OffsetDateTime latestPublishedAt,
            String dismissedTag,
            UUID updatedBy,
            OffsetDateTime updatedAt) {
    }
}
