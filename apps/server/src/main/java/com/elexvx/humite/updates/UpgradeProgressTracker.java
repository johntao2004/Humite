package com.elexvx.humite.updates;

import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import java.util.UUID;

/**
 * Tracks active upgrade job stage state and persists monotonic progress updates.
 */
final class UpgradeProgressTracker {
    private final SystemUpdateRepository repository;
    private final UUID jobId;
    private volatile UpgradeJobStatus status;
    private volatile int progressPercent;

    UpgradeProgressTracker(
            SystemUpdateRepository repository,
            UUID jobId,
            UpgradeJobStatus status,
            int progressPercent) {
        this.repository = repository;
        this.jobId = jobId;
        this.status = status;
        this.progressPercent = progressPercent;
    }

    void advance(UpgradeJobStatus nextStatus, String stage, int nextProgress, String message) {
        this.status = nextStatus;
        this.progressPercent = nextProgress;
        repository.updateJobProgress(jobId, nextStatus, stage, nextProgress, message);
    }

    UpgradeJobStatus status() {
        return status;
    }

    int progressPercent() {
        return progressPercent;
    }
}
