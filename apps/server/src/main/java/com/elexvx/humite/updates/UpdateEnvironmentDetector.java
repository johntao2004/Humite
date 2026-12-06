package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.ManualUpgradeStep;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeCapability;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AccessDeniedException;
import java.nio.file.Files;
import java.nio.file.NoSuchFileException;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * Probes the active runtime environment and determines whether in-app self-upgrade is supported
 * or must safely fall back to restricted mode with tailored manual instructions.
 */
@Component
public class UpdateEnvironmentDetector {
    static final String RUNTIME_DOCKER = "DOCKER";
    static final String RUNTIME_LOCAL = "LOCAL";

    static final String MODE_DOCKER_SOCKET = "DOCKER_SOCKET";
    static final String MODE_LOCAL_COMMAND = "LOCAL_COMMAND";
    static final String MODE_SIMULATED = "SIMULATED";
    static final String MODE_RESTRICTED = "RESTRICTED";

    private static final Duration SOCKET_PING_TIMEOUT = Duration.ofSeconds(2);

    private final HumiteProperties properties;
    private final HumiteMessages messages;
    private final DockerContainerProbe containerProbe;
    private final DockerSocketProbe socketProbe;
    private final CommandProbe commandProbe;

    public enum SocketProbeStatus {
        OK,
        MISSING,
        PERMISSION_DENIED,
        UNREACHABLE
    }

    public enum CommandProbeStatus {
        OK,
        NOT_CONFIGURED,
        NOT_EXECUTABLE
    }

    @FunctionalInterface
    public interface DockerContainerProbe {
        boolean isRunningInDocker();
    }

    @FunctionalInterface
    public interface DockerSocketProbe {
        SocketProbeStatus probe(Path socketPath);
    }

    @FunctionalInterface
    public interface CommandProbe {
        CommandProbeStatus probe(String commandPath);
    }

    @Autowired
    public UpdateEnvironmentDetector(HumiteProperties properties, HumiteMessages messages) {
        this(
                properties,
                messages,
                UpdateEnvironmentDetector::defaultDockerContainerProbe,
                UpdateEnvironmentDetector::defaultDockerSocketProbe,
                UpdateEnvironmentDetector::defaultCommandProbe
        );
    }

    UpdateEnvironmentDetector(
            HumiteProperties properties,
            HumiteMessages messages,
            DockerContainerProbe containerProbe,
            DockerSocketProbe socketProbe,
            CommandProbe commandProbe) {
        this.properties = properties;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.containerProbe = containerProbe == null ? UpdateEnvironmentDetector::defaultDockerContainerProbe : containerProbe;
        this.socketProbe = socketProbe == null ? UpdateEnvironmentDetector::defaultDockerSocketProbe : socketProbe;
        this.commandProbe = commandProbe == null ? UpdateEnvironmentDetector::defaultCommandProbe : commandProbe;
    }

    public UpgradeCapability detect(String targetTag) {
        HumiteProperties.Updates cfg = properties.updates();
        String runtime = detectRuntime(cfg.runtimeOverride());
        String mode = cfg.upgradeMode();
        String displayTag = (targetTag == null || targetTag.isBlank()) ? "<tag>" : targetTag.strip();

        return switch (mode) {
            case "disabled" -> restricted(
                    runtime,
                    "UPGRADE_DISABLED",
                    messages.get("updates.capability.disabled"),
                    displayTag
            );
            case "simulated" -> new UpgradeCapability(true, MODE_SIMULATED, runtime, null, null, List.of());
            case "docker-socket" -> evaluateDockerSocketOnly(cfg, runtime, displayTag);
            case "command" -> evaluateCommandOnly(cfg, runtime, displayTag);
            case "auto" -> evaluateAuto(cfg, runtime, displayTag);
            default -> restricted(
                    runtime,
                    "UPGRADE_MODE_INVALID",
                    messages.get("updates.capability.mode_invalid"),
                    displayTag
            );
        };
    }

    private UpgradeCapability evaluateDockerSocketOnly(
            HumiteProperties.Updates cfg,
            String runtime,
            String displayTag) {
        SocketProbeStatus socketStatus = probeEndpoint(cfg.dockerSocketPath());
        if (socketStatus == SocketProbeStatus.OK) {
            return new UpgradeCapability(true, MODE_DOCKER_SOCKET, runtime, null, null, List.of());
        }
        return restricted(runtime, socketReasonCode(socketStatus), socketReasonMessage(socketStatus), displayTag);
    }

    private UpgradeCapability evaluateCommandOnly(
            HumiteProperties.Updates cfg,
            String runtime,
            String displayTag) {
        CommandProbeStatus cmdStatus = commandProbe.probe(cfg.upgradeCommand());
        if (cmdStatus == CommandProbeStatus.OK) {
            return new UpgradeCapability(true, MODE_LOCAL_COMMAND, runtime, null, null, List.of());
        }
        return restricted(
                runtime,
                commandReasonCode(cmdStatus, false),
                commandReasonMessage(cmdStatus, false),
                displayTag
        );
    }

    private UpgradeCapability evaluateAuto(
            HumiteProperties.Updates cfg,
            String runtime,
            String displayTag) {
        if (RUNTIME_DOCKER.equals(runtime)) {
            SocketProbeStatus socketStatus = probeEndpoint(cfg.dockerSocketPath());
            if (socketStatus == SocketProbeStatus.OK) {
                return new UpgradeCapability(true, MODE_DOCKER_SOCKET, runtime, null, null, List.of());
            }
            CommandProbeStatus cmdStatus = commandProbe.probe(cfg.upgradeCommand());
            if (cmdStatus == CommandProbeStatus.OK) {
                return new UpgradeCapability(true, MODE_LOCAL_COMMAND, runtime, null, null, List.of());
            }
            return restricted(runtime, socketReasonCode(socketStatus), socketReasonMessage(socketStatus), displayTag);
        }

        CommandProbeStatus cmdStatus = commandProbe.probe(cfg.upgradeCommand());
        if (cmdStatus == CommandProbeStatus.OK) {
            return new UpgradeCapability(true, MODE_LOCAL_COMMAND, runtime, null, null, List.of());
        }
        return restricted(
                runtime,
                commandReasonCode(cmdStatus, true),
                commandReasonMessage(cmdStatus, true),
                displayTag
        );
    }

    private String detectRuntime(String runtimeOverride) {
        if ("docker".equalsIgnoreCase(runtimeOverride)) {
            return RUNTIME_DOCKER;
        }
        if ("local".equalsIgnoreCase(runtimeOverride)) {
            return RUNTIME_LOCAL;
        }
        return containerProbe.isRunningInDocker() ? RUNTIME_DOCKER : RUNTIME_LOCAL;
    }

    private UpgradeCapability restricted(String runtime, String reasonCode, String reasonMessage, String displayTag) {
        return new UpgradeCapability(
                false,
                MODE_RESTRICTED,
                runtime,
                reasonCode,
                reasonMessage,
                buildManualSteps(runtime, displayTag)
        );
    }

    List<ManualUpgradeStep> buildManualSteps(String runtime, String displayTag) {
        if (RUNTIME_DOCKER.equals(runtime)) {
            String targetImage = properties.updates().dockerImageWithTag(displayTag);
            return List.of(
                    new ManualUpgradeStep(
                            messages.get("updates.manual.docker.pull.title"),
                            messages.get("updates.manual.docker.pull.description", targetImage),
                            "HUMITE_IMAGE=" + targetImage + " docker compose pull app worker"
                    ),
                    new ManualUpgradeStep(
                            messages.get("updates.manual.docker.recreate.title"),
                            messages.get("updates.manual.docker.recreate.description"),
                            "HUMITE_IMAGE=" + targetImage + " docker compose up -d app worker"
                    ),
                    new ManualUpgradeStep(
                            messages.get("updates.manual.docker.verify.title"),
                            messages.get("updates.manual.docker.verify.description"),
                            "docker compose ps && docker compose logs -f app"
                    )
            );
        }
        return List.of(
                new ManualUpgradeStep(
                        messages.get("updates.manual.local.checkout.title"),
                        messages.get("updates.manual.local.checkout.description", displayTag),
                        "git fetch --tags && git checkout " + displayTag
                ),
                new ManualUpgradeStep(
                        messages.get("updates.manual.local.build.title"),
                        messages.get("updates.manual.local.build.description"),
                        "pnpm --dir apps/web build && ./apps/server/mvnw -f apps/server/pom.xml -DskipTests package"
                ),
                new ManualUpgradeStep(
                        messages.get("updates.manual.local.restart.title"),
                        messages.get("updates.manual.local.restart.description"),
                        "./scripts/start-local.sh"
                )
        );
    }

    private static String socketReasonCode(SocketProbeStatus status) {
        return switch (status) {
            case MISSING -> "DOCKER_SOCKET_MISSING";
            case PERMISSION_DENIED -> "DOCKER_SOCKET_PERMISSION_DENIED";
            case UNREACHABLE, OK -> "DOCKER_ENGINE_UNREACHABLE";
        };
    }

    private String socketReasonMessage(SocketProbeStatus status) {
        return switch (status) {
            case MISSING -> messages.get("updates.capability.docker_socket_missing");
            case PERMISSION_DENIED -> messages.get("updates.capability.docker_socket_permission_denied");
            case UNREACHABLE, OK -> messages.get("updates.capability.docker_engine_unreachable");
        };
    }

    private static String commandReasonCode(CommandProbeStatus status, boolean localAutoMode) {
        if (status == CommandProbeStatus.NOT_EXECUTABLE) {
            return "UPGRADE_COMMAND_NOT_EXECUTABLE";
        }
        return localAutoMode ? "LOCAL_COMMAND_NOT_CONFIGURED" : "UPGRADE_COMMAND_NOT_CONFIGURED";
    }

    private String commandReasonMessage(CommandProbeStatus status, boolean localAutoMode) {
        if (status == CommandProbeStatus.NOT_EXECUTABLE) {
            return messages.get("updates.capability.command_not_executable");
        }
        return messages.get(localAutoMode
                ? "updates.capability.local_command_not_configured"
                : "updates.capability.command_not_configured");
    }

    static boolean defaultDockerContainerProbe() {
        if (Files.exists(Path.of("/.dockerenv"))) {
            return true;
        }
        Path cgroup = Path.of("/proc/1/cgroup");
        if (!Files.isReadable(cgroup)) {
            return false;
        }
        try {
            String content = Files.readString(cgroup, StandardCharsets.UTF_8).toLowerCase(Locale.ROOT);
            return content.contains("docker")
                    || content.contains("containerd")
                    || content.contains("kubepods")
                    || content.contains("podman");
        } catch (IOException ex) {
            return false;
        }
    }

    private SocketProbeStatus probeEndpoint(String dockerSocketPath) {
        if (UnixSocketDockerClient.isRemoteEndpoint(dockerSocketPath)) {
            return defaultDockerSocketProbe(dockerSocketPath);
        }
        return socketProbe.probe(Path.of(dockerSocketPath));
    }

    static SocketProbeStatus defaultDockerSocketProbe(Path socketPath) {
        return socketPath == null ? SocketProbeStatus.MISSING : defaultDockerSocketProbe(socketPath.toString());
    }

    static SocketProbeStatus defaultDockerSocketProbe(String socketEndpoint) {
        if (socketEndpoint == null || socketEndpoint.isBlank()) {
            return SocketProbeStatus.MISSING;
        }
        boolean remote = UnixSocketDockerClient.isRemoteEndpoint(socketEndpoint);
        if (!remote && !Files.exists(Path.of(socketEndpoint))) {
            return SocketProbeStatus.MISSING;
        }
        UnixSocketDockerClient client = new UnixSocketDockerClient();
        try {
            UnixSocketDockerClient.DockerHttpResponse response = client.get(socketEndpoint, "/_ping", SOCKET_PING_TIMEOUT);
            if (response.statusCode() == 200 && "OK".equalsIgnoreCase(response.bodyText().strip())) {
                return SocketProbeStatus.OK;
            }
            return SocketProbeStatus.UNREACHABLE;
        } catch (NoSuchFileException ex) {
            return SocketProbeStatus.MISSING;
        } catch (AccessDeniedException ex) {
            return SocketProbeStatus.PERMISSION_DENIED;
        } catch (IOException ex) {
            String msg = ex.getMessage() == null ? "" : ex.getMessage().toLowerCase(Locale.ROOT);
            if (msg.contains("permission denied") || msg.contains("operation not permitted")) {
                return SocketProbeStatus.PERMISSION_DENIED;
            }
            if (msg.contains("no such file")) {
                return SocketProbeStatus.MISSING;
            }
            return SocketProbeStatus.UNREACHABLE;
        } catch (RuntimeException ex) {
            return SocketProbeStatus.UNREACHABLE;
        }
    }

    static CommandProbeStatus defaultCommandProbe(String commandPath) {
        if (commandPath == null || commandPath.isBlank()) {
            return CommandProbeStatus.NOT_CONFIGURED;
        }
        Path path = Path.of(commandPath.strip());
        if (!Files.isRegularFile(path) || !Files.isExecutable(path)) {
            return CommandProbeStatus.NOT_EXECUTABLE;
        }
        return CommandProbeStatus.OK;
    }
}
