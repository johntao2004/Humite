package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.DefaultUpgradeExecutor.HostnameSupplier;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpgradeJobView;
import com.elexvx.humite.updates.UnixSocketDockerClient.DockerHttpResponse;
import java.io.IOException;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Executes {@code DOCKER_SOCKET} upgrades over the Docker Engine UNIX socket API.
 */
final class DockerSocketUpgradeRunner {
    private static final Logger LOG = LoggerFactory.getLogger(DockerSocketUpgradeRunner.class);
    private static final Duration DOCKER_API_TIMEOUT = Duration.ofSeconds(30);
    private static final Duration DOCKER_PULL_TIMEOUT = Duration.ofMinutes(5);

    private static final String HELPER_SCRIPT = """
            set -eu
            restore_old_app() {
              if [ -n "${APP_CONTAINER_NAME:-}" ]; then
                curl -sf --unix-socket /var/run/docker.sock -X POST "http://localhost/containers/${APP_CONTAINER_ID}/rename?name=${APP_CONTAINER_NAME}" >/dev/null || true
              fi
              curl -sf --unix-socket /var/run/docker.sock -X POST "http://localhost/containers/${APP_CONTAINER_ID}/start" >/dev/null || true
            }
            curl -sf --unix-socket /var/run/docker.sock -X POST "http://localhost/containers/${APP_CONTAINER_ID}/stop?t=15" >/dev/null || true
            QUERY=""
            if [ -n "$APP_CONTAINER_NAME" ]; then
              if ! curl -sf --unix-socket /var/run/docker.sock -X POST "http://localhost/containers/${APP_CONTAINER_ID}/rename?name=${APP_BACKUP_NAME}" >/dev/null; then
                restore_old_app
                exit 1
              fi
              QUERY="?name=${APP_CONTAINER_NAME}"
            fi
            CREATE_RESP=$(printf '%s' "$APP_CREATE_PAYLOAD" | curl -sf --unix-socket /var/run/docker.sock -X POST -H "Content-Type: application/json" --data-binary @- "http://localhost/containers/create${QUERY}" || true)
            NEW_ID=$(printf '%s' "$CREATE_RESP" | sed -n 's/.*"Id"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p')
            if [ -z "$NEW_ID" ]; then
              echo "Failed to extract created container ID" >&2
              restore_old_app
              exit 1
            fi
            if ! curl -sf --unix-socket /var/run/docker.sock -X POST "http://localhost/containers/${NEW_ID}/start" >/dev/null; then
              curl -sf --unix-socket /var/run/docker.sock -X DELETE "http://localhost/containers/${NEW_ID}?force=true" >/dev/null || true
              restore_old_app
              exit 1
            fi
            curl -sf --unix-socket /var/run/docker.sock -X DELETE "http://localhost/containers/${APP_CONTAINER_ID}" >/dev/null || true
            """;

    private final HumiteProperties properties;
    private final HumiteMessages messages;
    private final ObjectMapper json;
    private final UnixSocketDockerClient dockerClient;
    private final HostnameSupplier hostnameSupplier;

    DockerSocketUpgradeRunner(
            HumiteProperties properties,
            HumiteMessages messages,
            ObjectMapper json,
            UnixSocketDockerClient dockerClient,
            HostnameSupplier hostnameSupplier) {
        this.properties = properties;
        this.messages = messages;
        this.json = json;
        this.dockerClient = dockerClient;
        this.hostnameSupplier = hostnameSupplier;
    }

    void execute(UpgradeJobView job, UpgradeProgressTracker tracker) throws IOException {
        String tag = DefaultUpgradeExecutor.requireSafeReleaseTag(job.targetTag(), messages);
        Path socketPath = Path.of(properties.updates().dockerSocketPath());
        String targetImage = properties.updates().dockerImageWithTag(tag);

        tracker.advance(UpgradeJobStatus.CHECKING, "CHECKING", 15,
                messages.get("updates.upgrade.stage.checking"));

        DockerHttpResponse pingResp = dockerClient.get(socketPath, "/_ping", DOCKER_API_TIMEOUT);
        if (pingResp.statusCode() != 200) {
            throw new UpgradeFailureException(15, "DOCKER_ENGINE_UNREACHABLE",
                    messages.get("updates.upgrade.error.docker_ping_failed", pingResp.statusCode()));
        }

        JsonNode appInspect = inspectSelfContainer(socketPath);
        String appId = appInspect.path("Id").asString("");
        String appName = stripLeadingSlash(appInspect.path("Name").asString(""));
        String composeProject = appInspect.path("Config").path("Labels").path("com.docker.compose.project").asString("");

        tracker.advance(UpgradeJobStatus.PULLING, "PULLING", 45,
                messages.get("updates.upgrade.stage.pulling", targetImage));

        String pullPath = "/images/create?fromImage="
                + urlEncode(properties.updates().dockerImage())
                + "&tag="
                + urlEncode(tag);
        DockerHttpResponse pullResp = dockerClient.post(socketPath, pullPath, "", DOCKER_PULL_TIMEOUT);
        if (pullResp.statusCode() >= 400) {
            throw new UpgradeFailureException(45, "DOCKER_IMAGE_PULL_FAILED",
                    messages.get("updates.upgrade.error.docker_pull_http", pullResp.statusCode()));
        }
        verifyPullStreamSucceeded(pullResp.bodyText());

        tracker.advance(UpgradeJobStatus.APPLYING, "APPLYING", 75,
                messages.get("updates.upgrade.stage.applying", targetImage));

        String jobSuffix = job.id().toString().substring(0, 8);
        replaceSiblingWorkerIfPresent(socketPath, appId, composeProject, targetImage, jobSuffix);
        String appReplacementJson = buildReplacementContainerJson(appInspect, targetImage);

        // Persist RESTARTING before spawning the helper container that stops and recreates the app container.
        tracker.advance(UpgradeJobStatus.RESTARTING, "RESTARTING", 95,
                messages.get("updates.upgrade.stage.restarting", tag));

        spawnAppReplacementHelper(socketPath, targetImage, appId, appName, appInspect, appReplacementJson, jobSuffix);
    }

    private JsonNode inspectSelfContainer(Path socketPath) throws IOException {
        String hostname = hostnameSupplier.currentHostname();
        String trimmedHost = hostname == null ? "" : hostname.strip();
        if (!trimmedHost.isEmpty()) {
            DockerHttpResponse resp = dockerClient.get(
                    socketPath, "/containers/" + urlEncode(trimmedHost) + "/json", DOCKER_API_TIMEOUT);
            if (resp.statusCode() == 200) {
                return parseJson(resp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
            }
        }
        DockerHttpResponse listResp = dockerClient.get(
                socketPath, "/containers/json?all=true", DOCKER_API_TIMEOUT);
        if (listResp.statusCode() != 200) {
            throw new UpgradeFailureException(15, "DOCKER_INSPECT_FAILED",
                    messages.get("updates.upgrade.error.docker_list_failed", listResp.statusCode()));
        }
        JsonNode list = parseJson(listResp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
        if (!trimmedHost.isEmpty()) {
            for (JsonNode entry : list) {
                String id = entry.path("Id").asString("");
                if ((!id.isBlank() && id.startsWith(trimmedHost)) || containsContainerName(entry, trimmedHost)) {
                    DockerHttpResponse inspectResp = dockerClient.get(
                            socketPath, "/containers/" + urlEncode(id) + "/json", DOCKER_API_TIMEOUT);
                    if (inspectResp.statusCode() == 200) {
                        return parseJson(inspectResp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
                    }
                }
            }
        }
        return inspectAppServiceCandidate(socketPath, list);
    }

    private JsonNode inspectAppServiceCandidate(Path socketPath, JsonNode containerList) throws IOException {
        List<JsonNode> appCandidates = new ArrayList<>();
        Set<String> projects = new HashSet<>();
        for (JsonNode entry : containerList) {
            String service = entry.path("Labels").path("com.docker.compose.service").asString("");
            if ("app".equals(service)) {
                appCandidates.add(entry);
                projects.add(entry.path("Labels").path("com.docker.compose.project").asString(""));
            }
        }
        if (appCandidates.isEmpty()) {
            throw new UpgradeFailureException(15, "DOCKER_SELF_CONTAINER_NOT_FOUND",
                    messages.get("updates.upgrade.error.docker_self_not_found"));
        }
        if (appCandidates.size() > 1 && projects.size() > 1) {
            throw new UpgradeFailureException(15, "DOCKER_SELF_CONTAINER_AMBIGUOUS",
                    messages.get("updates.upgrade.error.docker_self_ambiguous"));
        }
        JsonNode selected = appCandidates.stream()
                .filter(entry -> "running".equalsIgnoreCase(entry.path("State").asString("")))
                .findFirst()
                .orElse(appCandidates.get(0));
        String selectedId = selected.path("Id").asString("");
        if (!selectedId.isBlank()) {
            DockerHttpResponse inspectResp = dockerClient.get(
                    socketPath, "/containers/" + urlEncode(selectedId) + "/json", DOCKER_API_TIMEOUT);
            if (inspectResp.statusCode() == 200) {
                return parseJson(inspectResp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
            }
        }
        throw new UpgradeFailureException(15, "DOCKER_SELF_CONTAINER_NOT_FOUND",
                messages.get("updates.upgrade.error.docker_self_not_found"));
    }

    private void replaceSiblingWorkerIfPresent(
            Path socketPath,
            String appId,
            String composeProject,
            String targetImage,
            String jobSuffix) throws IOException {
        DockerHttpResponse listResp = dockerClient.get(socketPath, "/containers/json?all=true", DOCKER_API_TIMEOUT);
        if (listResp.statusCode() != 200) {
            return;
        }
        JsonNode containers = parseJson(listResp.bodyText(), 75, "DOCKER_WORKER_REPLACE_FAILED");
        for (JsonNode entry : containers) {
            String id = entry.path("Id").asString("");
            if (id.isBlank() || id.equals(appId)) {
                continue;
            }
            JsonNode labels = entry.path("Labels");
            String service = labels.path("com.docker.compose.service").asString("");
            String project = labels.path("com.docker.compose.project").asString("");
            if (!"worker".equals(service)) {
                continue;
            }
            if (!composeProject.isBlank() && !composeProject.equals(project)) {
                continue;
            }
            replaceWorkerContainer(socketPath, id, targetImage, jobSuffix);
        }
    }

    private void replaceWorkerContainer(Path socketPath, String id, String targetImage, String jobSuffix)
            throws IOException {
        String encodedOldId = urlEncode(id);
        DockerHttpResponse inspectResp = dockerClient.get(
                socketPath, "/containers/" + encodedOldId + "/json", DOCKER_API_TIMEOUT);
        if (inspectResp.statusCode() != 200) {
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_inspect_failed", inspectResp.statusCode()));
        }
        JsonNode workerInspect = parseJson(inspectResp.bodyText(), 75, "DOCKER_WORKER_REPLACE_FAILED");
        String workerName = stripLeadingSlash(workerInspect.path("Name").asString(""));
        String workerCreateJson = buildReplacementContainerJson(workerInspect, targetImage);

        DockerHttpResponse stopResp = dockerClient.post(
                socketPath, "/containers/" + encodedOldId + "/stop?t=15", "", DOCKER_API_TIMEOUT);
        if (stopResp.statusCode() >= 400 && stopResp.statusCode() != 304) {
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_stop_failed", stopResp.statusCode()));
        }

        boolean renamed = false;
        if (!workerName.isBlank()) {
            String backupName = workerName + "-backup-" + jobSuffix;
            DockerHttpResponse renameResp = dockerClient.post(
                    socketPath, "/containers/" + encodedOldId + "/rename?name=" + urlEncode(backupName),
                    "", DOCKER_API_TIMEOUT);
            if (renameResp.statusCode() >= 400) {
                restoreOldWorkerQuietly(socketPath, encodedOldId, "");
                throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                        messages.get("updates.upgrade.error.docker_worker_rename_failed", renameResp.statusCode()));
            }
            renamed = true;
        }

        String createPath = workerName.isBlank()
                ? "/containers/create"
                : "/containers/create?name=" + urlEncode(workerName);
        DockerHttpResponse createResp = dockerClient.post(
                socketPath, createPath, workerCreateJson, DOCKER_API_TIMEOUT);
        if (createResp.statusCode() >= 400) {
            restoreOldWorkerQuietly(socketPath, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_recreate_failed", createResp.statusCode()));
        }

        String newWorkerId = parseJson(createResp.bodyText(), 75, "DOCKER_WORKER_REPLACE_FAILED")
                .path("Id").asString("").strip();
        if (newWorkerId.isBlank()) {
            restoreOldWorkerQuietly(socketPath, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_empty_id"));
        }

        String encodedNewWorkerId = urlEncode(newWorkerId);
        DockerHttpResponse startResp = dockerClient.post(
                socketPath, "/containers/" + encodedNewWorkerId + "/start", "", DOCKER_API_TIMEOUT);
        if (startResp.statusCode() >= 400 && startResp.statusCode() != 304) {
            deleteContainerQuietly(socketPath, encodedNewWorkerId);
            restoreOldWorkerQuietly(socketPath, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_start_failed", startResp.statusCode()));
        }

        DockerHttpResponse deleteResp = dockerClient.delete(
                socketPath, "/containers/" + encodedOldId, DOCKER_API_TIMEOUT);
        if (deleteResp.statusCode() >= 400 && deleteResp.statusCode() != 404) {
            LOG.warn("Failed to remove backup worker container {} after successful replacement: HTTP {}",
                    id, deleteResp.statusCode());
        }
    }

    private void spawnAppReplacementHelper(
            Path socketPath,
            String targetImage,
            String appId,
            String appName,
            JsonNode appInspect,
            String appReplacementJson,
            String jobSuffix) throws IOException {
        Map<String, Object> hostConfig = new LinkedHashMap<>();
        String hostSocketPath = resolveHostSocketPath(appInspect, properties.updates().dockerSocketPath());
        hostConfig.put("Binds", List.of(hostSocketPath + ":/var/run/docker.sock"));
        hostConfig.put("AutoRemove", true);
        JsonNode groupAdd = appInspect.path("HostConfig").path("GroupAdd");
        if (groupAdd.isArray() && !groupAdd.isEmpty()) {
            hostConfig.put("GroupAdd", groupAdd);
        }

        String encodedAppId = urlEncode(appId);
        String encodedAppName = appName.isBlank() ? "" : urlEncode(appName);
        String encodedBackupName = appName.isBlank() ? "" : urlEncode(appName + "-backup-" + jobSuffix);

        Map<String, Object> helperPayload = new LinkedHashMap<>();
        helperPayload.put("Image", targetImage);
        helperPayload.put("Entrypoint", List.of("sh", "-c"));
        helperPayload.put("Cmd", List.of(HELPER_SCRIPT));
        String appUser = appInspect.path("Config").path("User").asString("").strip();
        if (!appUser.isEmpty()) {
            helperPayload.put("User", appUser);
        }
        helperPayload.put("Env", List.of(
                "APP_CONTAINER_ID=" + encodedAppId,
                "APP_CONTAINER_NAME=" + encodedAppName,
                "APP_BACKUP_NAME=" + encodedBackupName,
                "APP_CREATE_PAYLOAD=" + appReplacementJson
        ));
        helperPayload.put("HostConfig", hostConfig);

        String helperJson = serializeJson(helperPayload);
        String helperName = "humite-upgrade-helper-" + jobSuffix;
        DockerHttpResponse createResp = dockerClient.post(
                socketPath, "/containers/create?name=" + urlEncode(helperName), helperJson, DOCKER_API_TIMEOUT);
        if (createResp.statusCode() == 409) {
            deleteContainerQuietly(socketPath, urlEncode(helperName));
            createResp = dockerClient.post(
                    socketPath, "/containers/create?name=" + urlEncode(helperName), helperJson, DOCKER_API_TIMEOUT);
        }
        if (createResp.statusCode() >= 400) {
            throw new UpgradeFailureException(95, "DOCKER_HELPER_SPAWN_FAILED",
                    messages.get("updates.upgrade.error.docker_helper_create_failed", createResp.statusCode()));
        }
        String helperId = parseJson(createResp.bodyText(), 95, "DOCKER_HELPER_SPAWN_FAILED")
                .path("Id").asString("").strip();
        if (helperId.isBlank()) {
            throw new UpgradeFailureException(95, "DOCKER_HELPER_SPAWN_FAILED",
                    messages.get("updates.upgrade.error.docker_helper_empty_id"));
        }
        String encodedHelperId = urlEncode(helperId);
        DockerHttpResponse startResp = dockerClient.post(
                socketPath, "/containers/" + encodedHelperId + "/start", "", DOCKER_API_TIMEOUT);
        if (startResp.statusCode() >= 400 && startResp.statusCode() != 304) {
            deleteContainerQuietly(socketPath, encodedHelperId);
            throw new UpgradeFailureException(95, "DOCKER_HELPER_SPAWN_FAILED",
                    messages.get("updates.upgrade.error.docker_helper_start_failed", startResp.statusCode()));
        }
    }

    private void restoreOldWorkerQuietly(Path socketPath, String encodedOldId, String originalName) {
        try {
            if (originalName != null && !originalName.isBlank()) {
                dockerClient.post(
                        socketPath,
                        "/containers/" + encodedOldId + "/rename?name=" + urlEncode(originalName),
                        "",
                        DOCKER_API_TIMEOUT);
            }
            dockerClient.post(socketPath, "/containers/" + encodedOldId + "/start", "", DOCKER_API_TIMEOUT);
        } catch (IOException ex) {
            LOG.warn("Failed to restore previous worker container during rollback", ex);
        }
    }

    private void deleteContainerQuietly(Path socketPath, String encodedId) {
        try {
            dockerClient.delete(socketPath, "/containers/" + encodedId + "?force=true", DOCKER_API_TIMEOUT);
        } catch (IOException ex) {
            LOG.debug("Failed to clean up container {}", encodedId, ex);
        }
    }

    private String buildReplacementContainerJson(JsonNode inspect, String targetImage) {
        JsonNode config = inspect.path("Config");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("Image", targetImage);
        copyIfPresent(config, "Env", payload);
        copyIfPresent(config, "Cmd", payload);
        copyIfPresent(config, "Entrypoint", payload);
        copyIfPresent(config, "Labels", payload);
        copyIfPresent(config, "ExposedPorts", payload);
        copyIfPresent(config, "WorkingDir", payload);
        copyIfPresent(config, "User", payload);

        JsonNode hostConfig = inspect.path("HostConfig");
        if (hostConfig.isObject()) {
            payload.put("HostConfig", hostConfig);
        }

        JsonNode networks = inspect.path("NetworkSettings").path("Networks");
        if (networks.isObject() && !networks.isEmpty()) {
            Map<String, Object> endpoints = new LinkedHashMap<>();
            networks.properties().forEach(entry -> {
                Map<String, Object> endpoint = new LinkedHashMap<>();
                JsonNode aliases = entry.getValue().path("Aliases");
                if (aliases.isArray()) {
                    endpoint.put("Aliases", aliases);
                }
                endpoints.put(entry.getKey(), endpoint);
            });
            payload.put("NetworkingConfig", Map.of("EndpointsConfig", endpoints));
        }
        return serializeJson(payload);
    }

    private void verifyPullStreamSucceeded(String ndjson) {
        if (ndjson == null || ndjson.isBlank()) {
            return;
        }
        for (String line : ndjson.split("\\R")) {
            String trimmed = line.strip();
            if (trimmed.isEmpty()) {
                continue;
            }
            try {
                JsonNode node = json.readTree(trimmed);
                if (node.hasNonNull("error") || node.hasNonNull("errorDetail")) {
                    String err = node.path("error").asString(node.path("errorDetail").path("message")
                            .asString(messages.get("updates.upgrade.error.docker_pull_failed")));
                    throw new UpgradeFailureException(45, "DOCKER_IMAGE_PULL_FAILED", err);
                }
            } catch (JacksonException ignored) {
                // Ignore non-JSON status lines in pull stream
            }
        }
    }

    private JsonNode parseJson(String raw, int progressPercent, String errorCode) {
        try {
            return json.readTree(raw);
        } catch (JacksonException ex) {
            throw new UpgradeFailureException(progressPercent, errorCode,
                    messages.get("updates.upgrade.error.docker_invalid_json"));
        }
    }

    private String serializeJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JacksonException ex) {
            throw new UpgradeFailureException(75, "DOCKER_PAYLOAD_SERIALIZATION_FAILED",
                    messages.get("updates.upgrade.error.docker_payload_serialize_failed"));
        }
    }

    private static boolean containsContainerName(JsonNode entry, String name) {
        JsonNode names = entry.path("Names");
        if (!names.isArray()) {
            return false;
        }
        String expected = "/" + name;
        for (JsonNode item : names) {
            String candidate = item.asString("");
            if (expected.equals(candidate) || name.equals(candidate)) {
                return true;
            }
        }
        return false;
    }

    private static String resolveHostSocketPath(JsonNode appInspect, String configuredSocketPath) {
        String normalizedTarget = Path.of(configuredSocketPath).normalize().toString();
        JsonNode mounts = appInspect.path("Mounts");
        if (mounts.isArray()) {
            for (JsonNode mount : mounts) {
                String destination = mount.path("Destination").asString("");
                String source = mount.path("Source").asString("");
                if (!destination.isBlank() && !source.isBlank()
                        && (configuredSocketPath.equals(destination)
                        || normalizedTarget.equals(Path.of(destination).normalize().toString()))) {
                    return source;
                }
            }
        }
        return configuredSocketPath;
    }

    private static void copyIfPresent(JsonNode source, String field, Map<String, Object> target) {
        JsonNode value = source.get(field);
        if (value != null && !value.isNull() && !value.isMissingNode()) {
            target.put(field, value);
        }
    }

    private static String stripLeadingSlash(String name) {
        if (name == null) {
            return "";
        }
        String trimmed = name.strip();
        return trimmed.startsWith("/") ? trimmed.substring(1) : trimmed;
    }

    private static String urlEncode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
