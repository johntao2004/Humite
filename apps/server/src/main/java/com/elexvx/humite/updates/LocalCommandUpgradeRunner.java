package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * Executes {@code LOCAL_COMMAND} upgrades with tag validation, bounded output capture, and timeouts.
 */
final class LocalCommandUpgradeRunner {
    private static final int MAX_COMMAND_OUTPUT_BYTES = 4096;

    private final HumiteProperties properties;
    private final HumiteMessages messages;
    private final Duration commandTimeout;

    LocalCommandUpgradeRunner(HumiteProperties properties, HumiteMessages messages, Duration commandTimeout) {
        this.properties = properties;
        this.messages = messages;
        this.commandTimeout = commandTimeout;
    }

    void execute(UpgradeJobView job, UpgradeProgressTracker tracker) throws IOException, InterruptedException {
        String tag = DefaultUpgradeExecutor.requireSafeReleaseTag(job.targetTag(), messages);
        String commandPath = properties.updates().upgradeCommand();
        if (UpdateEnvironmentDetector.defaultCommandProbe(commandPath) != UpdateEnvironmentDetector.CommandProbeStatus.OK) {
            throw new UpgradeFailureException(0, "UPGRADE_COMMAND_NOT_EXECUTABLE",
                    messages.get("updates.capability.command_not_executable"));
        }

        tracker.advance(UpgradeJobStatus.CHECKING, "CHECKING", 15,
                messages.get("updates.upgrade.stage.checking"));
        tracker.advance(UpgradeJobStatus.PULLING, "PULLING", 45,
                messages.get("updates.upgrade.stage.pulling", tag));
        tracker.advance(UpgradeJobStatus.APPLYING, "APPLYING", 75,
                messages.get("updates.upgrade.stage.applying", tag));

        runProcess(commandPath, tag, job);

        tracker.advance(UpgradeJobStatus.RESTARTING, "RESTARTING", 95,
                messages.get("updates.upgrade.stage.restarting", tag));
    }

    private void runProcess(String commandPath, String tag, UpgradeJobView job)
            throws IOException, InterruptedException {
        ProcessBuilder pb = new ProcessBuilder(List.of(commandPath, tag));
        pb.redirectErrorStream(true);
        Map<String, String> env = pb.environment();
        env.put("HUMITE_TARGET_TAG", tag);
        env.put("HUMITE_TARGET_VERSION", job.targetVersion());
        env.put("HUMITE_CURRENT_VERSION", job.fromVersion());
        env.put("HUMITE_UPGRADE_JOB_ID", job.id().toString());

        Process process = pb.start();
        ByteArrayOutputStream outputBuffer = new ByteArrayOutputStream();
        Thread outputReader = new Thread(
                () -> readBoundedOutput(process.getInputStream(), outputBuffer),
                "humite-upgrade-cmd-reader"
        );
        outputReader.setDaemon(true);
        outputReader.start();

        long timeoutMs = Math.max(1L, commandTimeout.toMillis());
        boolean finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
        if (!finished) {
            process.descendants().forEach(ProcessHandle::destroyForcibly);
            process.destroyForcibly();
            waitForProcessExitQuietly(process, 1000L);
            stopOutputReader(process, outputReader, 500L);
            String outputSnippet = extractOutputSnippet(outputBuffer);
            throw new UpgradeFailureException(75, "UPGRADE_COMMAND_TIMEOUT",
                    outputSnippet.isBlank() ? messages.get("updates.upgrade.error.command_timeout") : outputSnippet);
        }

        stopOutputReader(process, outputReader, 2000L);
        String outputSnippet = extractOutputSnippet(outputBuffer);
        int exitCode = process.exitValue();
        if (exitCode != 0) {
            String detail = outputSnippet.isBlank()
                    ? messages.get("updates.upgrade.error.command_failed_code", exitCode)
                    : "Exit code " + exitCode + ": " + outputSnippet;
            throw new UpgradeFailureException(75, "UPGRADE_COMMAND_FAILED", detail);
        }
    }

    private static void stopOutputReader(Process process, Thread outputReader, long initialJoinMs) {
        joinQuietly(outputReader, initialJoinMs);
        if (outputReader.isAlive()) {
            closeQuietly(process.getInputStream());
            outputReader.interrupt();
            joinQuietly(outputReader, 500L);
        }
    }

    private static void readBoundedOutput(InputStream stream, ByteArrayOutputStream out) {
        if (stream == null) {
            return;
        }
        byte[] buf = new byte[1024];
        try {
            int read;
            while ((read = stream.read(buf)) != -1) {
                synchronized (out) {
                    int remaining = MAX_COMMAND_OUTPUT_BYTES - out.size();
                    if (remaining > 0) {
                        out.write(buf, 0, Math.min(read, remaining));
                    }
                }
            }
        } catch (IOException ignored) {
            // Stream closed on process termination or timeout
        }
    }

    private static String extractOutputSnippet(ByteArrayOutputStream out) {
        synchronized (out) {
            return out.toString(StandardCharsets.UTF_8).strip();
        }
    }

    private static void waitForProcessExitQuietly(Process process, long timeoutMs) {
        try {
            process.waitFor(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    private static void joinQuietly(Thread thread, long timeoutMs) {
        try {
            thread.join(timeoutMs);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
        }
    }

    private static void closeQuietly(InputStream stream) {
        if (stream == null) {
            return;
        }
        try {
            stream.close();
        } catch (IOException ignored) {
            // Ignore close failure
        }
    }
}
