package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import java.util.List;
import java.util.Optional;
import java.util.function.BiFunction;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Projects persisted {@link UpgradeJobView} records into the caller's active locale without schema changes.
 */
final class SystemUpdateJobLocalizer {
    private static final Pattern EXIT_CODE_OUTPUT_PATTERN = Pattern.compile("^Exit code (\\d+): (.*)$", Pattern.DOTALL);
    private static final Pattern EXIT_CODE_ONLY_PATTERN = Pattern.compile("^Exit code (\\d+)$");
    private static final Pattern EXIT_CODE_ONLY_EN_PATTERN = Pattern.compile("^Upgrade command exited with code (\\d+)\\.$");
    private static final Pattern EXIT_CODE_ONLY_ZH_PATTERN = Pattern.compile("^升级命令执行失败（退出码 (\\d+)）。$");
    private static final Pattern INTERRUPTED_STAGE_PATTERN = Pattern.compile(
            "\\b(PENDING|CHECKING|PULLING|APPLYING|RESTARTING)\\b");
    private static final Pattern DOCKER_IMAGE_CMD_PATTERN = Pattern.compile("^HUMITE_IMAGE=(\\S+)\\s+docker compose pull\\b");
    private static final Object[] EMPTY_ARGS = new Object[0];

    private static final List<ManualStepRule> MANUAL_STEP_RULES = List.of(
            new ManualStepRule(
                    (cmd, tag) -> {
                        Matcher matcher = DOCKER_IMAGE_CMD_PATTERN.matcher(cmd);
                        return matcher.find() ? Optional.of(new Object[] {matcher.group(1)}) : Optional.empty();
                    },
                    "updates.manual.docker.pull.title",
                    "updates.manual.docker.pull.description"
            ),
            containsRule("docker compose up -d",
                    "updates.manual.docker.recreate.title", "updates.manual.docker.recreate.description"),
            containsRule("docker compose ps",
                    "updates.manual.docker.verify.title", "updates.manual.docker.verify.description"),
            new ManualStepRule(
                    (cmd, tag) -> cmd.startsWith("git fetch --tags")
                            ? Optional.of(new Object[] {tag})
                            : Optional.empty(),
                    "updates.manual.local.checkout.title",
                    "updates.manual.local.checkout.description"
            ),
            containsRule("mvnw",
                    "updates.manual.local.build.title", "updates.manual.local.build.description"),
            containsRule("start-local.sh",
                    "updates.manual.local.restart.title", "updates.manual.local.restart.description")
    );

    private final HumiteMessages messages;
    private final AppVersionProvider versionProvider;

    SystemUpdateJobLocalizer(HumiteMessages messages, AppVersionProvider versionProvider) {
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.versionProvider = versionProvider;
    }

    UpgradeJobView localizeJob(UpgradeJobView job) {
        if (job == null) {
            return null;
        }
        String localizedMessage = resolveJobMessage(job);
        String localizedErrorDetail = resolveJobErrorDetail(job);
        List<ManualUpgradeStep> localizedSteps = localizeManualSteps(job);
        return new UpgradeJobView(
                job.id(),
                job.targetTag(),
                job.targetVersion(),
                job.fromVersion(),
                job.channel(),
                job.strategy(),
                job.status(),
                job.stage(),
                job.progressPercent(),
                localizedMessage,
                job.errorCode(),
                localizedErrorDetail,
                localizedSteps,
                job.requestedBy(),
                job.startedAt(),
                job.completedAt(),
                job.updatedAt()
        );
    }

    private String resolveJobMessage(UpgradeJobView job) {
        if (job.status() == null) {
            return job.message();
        }
        String tag = job.targetTag() == null ? "" : job.targetTag();
        String version = job.targetVersion() == null ? tag : job.targetVersion();
        return switch (job.status()) {
            case PENDING -> messages.get("updates.upgrade.stage.pending");
            case CHECKING -> messages.get("updates.upgrade.stage.checking");
            case PULLING -> messages.get("updates.upgrade.stage.pulling", tag);
            case APPLYING -> messages.get("updates.upgrade.stage.applying", tag);
            case RESTARTING -> messages.get("updates.upgrade.stage.restarting", tag);
            case SUCCEEDED -> messages.get("updates.upgrade.stage.succeeded", version);
            case FAILED -> messages.get("updates.upgrade.stage.failed");
            case BLOCKED -> resolveCapabilityReason(job.errorCode(), job.message());
        };
    }

    private String resolveJobErrorDetail(UpgradeJobView job) {
        if (job.status() == UpgradeJobStatus.BLOCKED) {
            return job.errorDetail() == null ? null : resolveCapabilityReason(job.errorCode(), job.errorDetail());
        }
        if (job.status() != UpgradeJobStatus.FAILED || job.errorCode() == null) {
            return job.errorDetail();
        }
        String raw = job.errorDetail();
        return switch (job.errorCode()) {
            case "UPGRADE_INTERRUPTED" -> resolveInterruptedDetail(raw);
            case "UPGRADE_RESTART_INCOMPLETE" -> {
                String current = versionProvider != null && versionProvider.currentVersion() != null
                        ? versionProvider.currentVersion()
                        : (job.fromVersion() == null ? "" : job.fromVersion());
                String target = job.targetVersion() == null ? "" : job.targetVersion();
                yield messages.get("updates.upgrade.error.restart_incomplete", current, target);
            }
            case "INVALID_RELEASE_TAG" -> messages.get("error.updates.invalid_release_tag");
            case "UPGRADE_COMMAND_NOT_EXECUTABLE" -> messages.get("updates.capability.command_not_executable");
            case "DOCKER_SELF_CONTAINER_NOT_FOUND" -> messages.get("updates.upgrade.error.docker_self_not_found");
            case "DOCKER_SELF_CONTAINER_AMBIGUOUS" -> messages.get("updates.upgrade.error.docker_self_ambiguous");
            case "DOCKER_PAYLOAD_SERIALIZATION_FAILED" ->
                    messages.get("updates.upgrade.error.docker_payload_serialize_failed");
            case "UPGRADE_COMMAND_TIMEOUT" -> isBlankOrGeneric(raw)
                    ? messages.get("updates.upgrade.error.command_timeout")
                    : raw;
            case "UPGRADE_COMMAND_FAILED" -> resolveCommandFailedDetail(raw);
            case "UPGRADE_DISPATCH_FAILED" -> isBlankOrGeneric(raw)
                    ? messages.get("updates.upgrade.error.dispatch_failed")
                    : raw;
            case "UPGRADE_UNEXPECTED_ERROR" -> isBlankOrGeneric(raw)
                    ? messages.get("updates.upgrade.error.failed_generic")
                    : raw;
            default -> raw;
        };
    }

    private String resolveInterruptedDetail(String raw) {
        if (raw != null) {
            Matcher matcher = INTERRUPTED_STAGE_PATTERN.matcher(raw);
            if (matcher.find()) {
                return messages.get("updates.upgrade.error.interrupted_at_stage", matcher.group(1));
            }
        }
        return messages.get("updates.upgrade.error.interrupted");
    }

    private String resolveCommandFailedDetail(String raw) {
        if (raw != null) {
            Matcher outputMatcher = EXIT_CODE_OUTPUT_PATTERN.matcher(raw);
            if (outputMatcher.matches()) {
                return messages.get("updates.upgrade.error.command_failed_output",
                        outputMatcher.group(1), outputMatcher.group(2));
            }
            Optional<String> code = matchExitCodeOnly(raw);
            if (code.isPresent()) {
                return messages.get("updates.upgrade.error.command_failed_code", code.get());
            }
        }
        return isBlankOrGeneric(raw) ? messages.get("updates.upgrade.error.failed_generic") : raw;
    }

    private String resolveCapabilityReason(String reasonCode, String fallback) {
        if (reasonCode == null) {
            return fallback;
        }
        return switch (reasonCode) {
            case "UPGRADE_DISABLED" -> messages.get("updates.capability.disabled");
            case "UPGRADE_MODE_INVALID" -> messages.get("updates.capability.mode_invalid");
            case "DOCKER_SOCKET_MISSING" -> messages.get("updates.capability.docker_socket_missing");
            case "DOCKER_SOCKET_PERMISSION_DENIED" ->
                    messages.get("updates.capability.docker_socket_permission_denied");
            case "DOCKER_ENGINE_UNREACHABLE" -> messages.get("updates.capability.docker_engine_unreachable");
            case "UPGRADE_COMMAND_NOT_EXECUTABLE" -> messages.get("updates.capability.command_not_executable");
            case "LOCAL_COMMAND_NOT_CONFIGURED" -> messages.get("updates.capability.local_command_not_configured");
            case "UPGRADE_COMMAND_NOT_CONFIGURED" -> messages.get("updates.capability.command_not_configured");
            default -> fallback != null && !fallback.isBlank() ? fallback : messages.get("updates.capability.disabled");
        };
    }

    private List<ManualUpgradeStep> localizeManualSteps(UpgradeJobView job) {
        List<ManualUpgradeStep> steps = job.manualSteps();
        if (steps == null || steps.isEmpty()) {
            return List.of();
        }
        String displayTag = (job.targetTag() == null || job.targetTag().isBlank()) ? "<tag>" : job.targetTag();
        return steps.stream().map(step -> localizeManualStep(step, displayTag)).toList();
    }

    private ManualUpgradeStep localizeManualStep(ManualUpgradeStep step, String displayTag) {
        if (step == null || step.command() == null) {
            return step;
        }
        String cmd = step.command();
        for (ManualStepRule rule : MANUAL_STEP_RULES) {
            Optional<Object[]> args = rule.matcher().apply(cmd, displayTag);
            if (args.isPresent()) {
                return new ManualUpgradeStep(
                        messages.get(rule.titleKey()),
                        messages.get(rule.descriptionKey(), args.get()),
                        cmd
                );
            }
        }
        return step;
    }

    private static ManualStepRule containsRule(String substring, String titleKey, String descriptionKey) {
        return new ManualStepRule(
                (cmd, tag) -> cmd.contains(substring) ? Optional.of(EMPTY_ARGS) : Optional.empty(),
                titleKey,
                descriptionKey
        );
    }

    private static Optional<String> matchExitCodeOnly(String value) {
        for (Pattern pattern : List.of(EXIT_CODE_ONLY_EN_PATTERN, EXIT_CODE_ONLY_ZH_PATTERN, EXIT_CODE_ONLY_PATTERN)) {
            Matcher matcher = pattern.matcher(value);
            if (matcher.matches()) {
                return Optional.of(matcher.group(1));
            }
        }
        return Optional.empty();
    }

    private static boolean isBlankOrGeneric(String value) {
        return value == null || value.isBlank();
    }

    private record ManualStepRule(
            BiFunction<String, String, Optional<Object[]>> matcher,
            String titleKey,
            String descriptionKey) {}
}
