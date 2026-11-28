package com.elexvx.humite.updates;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Profile-agnostic scheduler that triggers periodic GitHub update checks coordinated via PostgreSQL lease.
 */
@Component
public class SystemUpdateScheduler {
    private static final Logger LOG = LoggerFactory.getLogger(SystemUpdateScheduler.class);

    private final SystemUpdateService systemUpdateService;

    public SystemUpdateScheduler(SystemUpdateService systemUpdateService) {
        this.systemUpdateService = systemUpdateService;
    }

    @Scheduled(
            fixedDelayString = "${humite.updates.auto-check-poll-delay:15m}",
            initialDelayString = "${humite.updates.auto-check-initial-delay:30s}"
    )
    public void poll() {
        try {
            systemUpdateService.runScheduledCheckIfDue();
        } catch (Exception ex) {
            LOG.warn("Scheduled system update check failed", ex);
        }
    }
}
