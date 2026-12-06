package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.DefaultUpgradeExecutor.HostnameSupplier;
import com.elexvx.humite.updates.DefaultUpgradeExecutor.StepPause;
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
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Executes {@code DOCKER_SOCKET} upgrades over the Docker Engine UNIX socket or HTTP socket proxy API.
 */
final class DockerSocketUpgradeRunner {
    private static final Logger LOG = LoggerFactory.getLogger(DockerSocketUpgradeRunner.class);
    private static final Duration DOCKER_API_TIMEOUT = Duration.ofSeconds(30);
    private static final Duration DEFAULT_PULL_TIMEOUT = Duration.ofMinutes(15);
    private static final Duration PULL_RETRY_DELAY = Duration.ofSeconds(2);
    private static final int PULL_PROGRESS_START = 45;
    private static final int PULL_PROGRESS_END = 68;
    private static final int PULL_PROGRESS_MIN_STEP = 2;
    private static final int MAX_PULL_ATTEMPTS = 2;

    private static final String HELPER_SCRIPT = """
            set -eu
            docker_curl() {
              method="$1"
              endpoint="$2"
              if [ -n "${DOCKER_API_URL:-}" ]; then
                curl -sf -X "$method" "${DOCKER_API_URL}${endpoint}" >/dev/null
              else
                curl -sf --unix-socket /var/run/docker.sock -X "$method" "http://localhost${endpoint}" >/dev/null
              fi
            }
            docker_post_json() {
              endpoint="$1"
              if [ -n "${DOCKER_API_URL:-}" ]; then
                curl -sf -X POST -H "Content-Type: application/json" --data-binary @- "${DOCKER_API_URL}${endpoint}"
              else
                curl -sf --unix-socket /var/run/docker.sock -X POST -H "Content-Type: application/json" --data-binary @- "http://localhost${endpoint}"
              fi
            }
            restore_old_app() {
              if [ -n "${APP_CONTAINER_NAME:-}" ]; then
                docker_curl POST "/containers/${APP_CONTAINER_ID}/rename?name=${APP_CONTAINER_NAME}" || true
              fi
              docker_curl POST "/containers/${APP_CONTAINER_ID}/start" || true
            }
            docker_curl POST "/containers/${APP_CONTAINER_ID}/stop?t=15" || true
            QUERY=""
            if [ -n "$APP_CONTAINER_NAME" ]; then
              if ! docker_curl POST "/containers/${APP_CONTAINER_ID}/rename?name=${APP_BACKUP_NAME}"; then
                restore_old_app
                exit 1
              fi
              QUERY="?name=${APP_CONTAINER_NAME}"
            fi
            CREATE_RESP=$(printf '%s' "$APP_CREATE_PAYLOAD" | docker_post_json "/containers/create${QUERY}" || true)
            NEW_ID=$(printf '%s' "$CREATE_RESP" | sed -n 's/.*"Id"[[:space:]]*:[[:space:]]*"\\([^"]*\\)".*/\\1/p')
            if [ -z "$NEW_ID" ]; then
              echo "Failed to extract created container ID" >&2
              restore_old_app
              exit 1
            fi
            if ! docker_curl POST "/containers/${NEW_ID}/start"; then
              docker_curl DELETE "/containers/${NEW_ID}?force=true" || true
              restore_old_app
              exit 1
            fi
            docker_curl DELETE "/containers/${APP_CONTAINER_ID}" || true
            """;

    private final HumiteProperties properties;
    private final HumiteMessages messages;
    private final ObjectMapper json;
    private final UnixSocketDockerClient dockerClient;
    private final HostnameSupplier hostnameSupplier;
    private final StepPause stepPause;

    DockerSocketUpgradeRunner(
            HumiteProperties properties,
            HumiteMessages messages,
            ObjectMapper json,
            UnixSocketDockerClient dockerClient,
            HostnameSupplier hostnameSupplier) {
        this(
                properties,
                messages,
                json,
                dockerClient,
                hostnameSupplier,
                duration -> Thread.sleep(duration.toMillis())
        );
    }

    DockerSocketUpgradeRunner(
            HumiteProperties properties,
            HumiteMessages messages,
            ObjectMapper json,
            UnixSocketDockerClient dockerClient,
            HostnameSupplier hostnameSupplier,
            StepPause stepPause) {
        this.properties = properties;
        this.messages = messages;
        this.json = json;
        this.dockerClient = dockerClient;
        this.hostnameSupplier = hostnameSupplier;
        this.stepPause = stepPause == null ? duration -> Thread.sleep(duration.toMillis()) : stepPause;
    }

    void execute(UpgradeJobView job, UpgradeProgressTracker tracker) throws IOException {
        String tag = DefaultUpgradeExecutor.requireSafeReleaseTag(job.targetTag(), messages);
        String socketEndpoint = properties.updates().dockerSocketPath();

        tracker.advance(UpgradeJobStatus.CHECKING, "CHECKING", 15,
                messages.get("updates.upgrade.stage.checking"));

        DockerHttpResponse pingResp = dockerClient.get(socketEndpoint, "/_ping", DOCKER_API_TIMEOUT);
        if (pingResp.statusCode() != 200) {
            throw new UpgradeFailureException(15, "DOCKER_ENGINE_UNREACHABLE",
                    messages.get("updates.upgrade.error.docker_ping_failed", pingResp.statusCode()));
        }

        JsonNode appInspect = inspectSelfContainer(socketEndpoint);
        String appId = appInspect.path("Id").asString("");
        String appName = stripLeadingSlash(appInspect.path("Name").asString(""));
        String composeProject = appInspect.path("Config").path("Labels").path("com.docker.compose.project").asString("");

        String targetImage = pullImageWithCompatibilityAndRetry(socketEndpoint, tag, tracker);

        tracker.advance(UpgradeJobStatus.APPLYING, "APPLYING", 75,
                messages.get("updates.upgrade.stage.applying", targetImage));

        String jobSuffix = job.id().toString().substring(0, 8);
        replaceSiblingWorkerIfPresent(socketEndpoint, appId, composeProject, targetImage, jobSuffix);
        String appReplacementJson = buildReplacementContainerJson(appInspect, targetImage);

        // Persist RESTARTING before spawning the helper container that stops and recreates the app container.
        tracker.advance(UpgradeJobStatus.RESTARTING, "RESTARTING", 95,
                messages.get("updates.upgrade.stage.restarting", tag));

        spawnAppReplacementHelper(socketEndpoint, targetImage, appId, appName, appInspect, appReplacementJson, jobSuffix);
    }

    private String pullImageWithCompatibilityAndRetry(
            String socketEndpoint,
            String requestedTag,
            UpgradeProgressTracker tracker) throws IOException {
        List<String> candidateTags = buildCandidateTags(requestedTag);
        Duration pullTimeout = resolvePullTimeout();
        UpgradeFailureException lastTagNotFound = null;

        for (int idx = 0; idx < candidateTags.size(); idx++) {
            String candidateTag = candidateTags.get(idx);
            String candidateImage = properties.updates().dockerImageWithTag(candidateTag);
            String pullPath = "/images/create?fromImage="
                    + urlEncode(properties.updates().dockerImage())
                    + "&tag="
                    + urlEncode(candidateTag);

            if (idx > 0) {
                LOG.info("Docker image tag '{}' was not found; retrying compatible tag '{}'",
                        candidateTags.get(idx - 1), candidateTag);
            }
            tracker.advance(UpgradeJobStatus.PULLING, "PULLING", PULL_PROGRESS_START,
                    messages.get("updates.upgrade.stage.pulling", candidateImage));

            boolean tagMissing = false;
            for (int attempt = 1; attempt <= MAX_PULL_ATTEMPTS; attempt++) {
                PullProgressConsumer consumer = new PullProgressConsumer(candidateImage, tracker);
                try {
                    DockerHttpResponse pullResp = dockerClient.postStreaming(
                            socketEndpoint, pullPath, "", pullTimeout, consumer::onLine);
                    if (pullResp.statusCode() >= 400) {
                        String detail = firstNonBlank(consumer.errorMessage(), extractDockerErrorMessage(pullResp.bodyText()));
                        if (pullResp.statusCode() == 404 || isTagNotFoundError(detail)) {
                            lastTagNotFound = new UpgradeFailureException(
                                    PULL_PROGRESS_START,
                                    "DOCKER_IMAGE_PULL_FAILED",
                                    detail != null ? detail
                                            : messages.get("updates.upgrade.error.docker_pull_http", pullResp.statusCode())
                            );
                            tagMissing = true;
                            break;
                        }
                        UpgradeFailureException pullException = new UpgradeFailureException(
                                PULL_PROGRESS_START,
                                "DOCKER_IMAGE_PULL_FAILED",
                                detail != null ? detail
                                        : messages.get("updates.upgrade.error.docker_pull_http", pullResp.statusCode())
                        );
                        if (pullResp.statusCode() >= 500 && attempt < MAX_PULL_ATTEMPTS) {
                            LOG.warn("Docker pull for '{}' returned HTTP {} (attempt {}/{}), retrying",
                                    candidateImage, pullResp.statusCode(), attempt, MAX_PULL_ATTEMPTS);
                            pauseBeforeRetry();
                            continue;
                        }
                        throw pullException;
                    }
                    if (consumer.errorMessage() != null) {
                        String streamErr = consumer.errorMessage();
                        if (isTagNotFoundError(streamErr)) {
                            lastTagNotFound = new UpgradeFailureException(
                                    PULL_PROGRESS_START, "DOCKER_IMAGE_PULL_FAILED", streamErr);
                            tagMissing = true;
                            break;
                        }
                        if (attempt < MAX_PULL_ATTEMPTS && isTransientPullError(streamErr)) {
                            LOG.warn("Docker pull for '{}' hit transient stream error (attempt {}/{}): {}",
                                    candidateImage, attempt, MAX_PULL_ATTEMPTS, streamErr);
                            pauseBeforeRetry();
                            continue;
                        }
                        throw new UpgradeFailureException(PULL_PROGRESS_START, "DOCKER_IMAGE_PULL_FAILED", streamErr);
                    }
                    return candidateImage;
                } catch (IOException ex) {
                    if (attempt < MAX_PULL_ATTEMPTS) {
                        LOG.warn("Docker pull for '{}' failed with I/O error (attempt {}/{}), retrying: {}",
                                candidateImage, attempt, MAX_PULL_ATTEMPTS, ex.getMessage());
                        pauseBeforeRetry();
                        continue;
                    }
                    throw ex;
                }
            }
            if (!tagMissing) {
                break;
            }
        }

        if (lastTagNotFound != null) {
            throw lastTagNotFound;
        }
        throw new UpgradeFailureException(PULL_PROGRESS_START, "DOCKER_IMAGE_PULL_FAILED",
                messages.get("updates.upgrade.error.docker_pull_failed"));
    }

    static List<String> buildCandidateTags(String requestedTag) {
        String trimmed = requestedTag == null ? "" : requestedTag.strip();
        LinkedHashSet<String> tags = new LinkedHashSet<>();
        if (!trimmed.isEmpty()) {
            tags.add(trimmed);
            String bare = (trimmed.startsWith("v") || trimmed.startsWith("V"))
                    ? trimmed.substring(1)
                    : trimmed;
            if (!bare.isBlank()) {
                tags.add("v" + bare);
                tags.add(bare);
            }
        }
        return List.copyOf(tags);
    }

    private Duration resolvePullTimeout() {
        Duration configured = properties.updates().dockerPullTimeout();
        if (configured == null || configured.isZero() || configured.isNegative()) {
            return DEFAULT_PULL_TIMEOUT;
        }
        return configured;
    }

    private void pauseBeforeRetry() throws IOException {
        try {
            stepPause.pause(PULL_RETRY_DELAY);
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted while waiting to retry Docker image pull", ex);
        }
    }

    private JsonNode inspectSelfContainer(String socketEndpoint) throws IOException {
        String hostname = hostnameSupplier.currentHostname();
        String trimmedHost = hostname == null ? "" : hostname.strip();
        if (!trimmedHost.isEmpty()) {
            DockerHttpResponse resp = dockerClient.get(
                    socketEndpoint, "/containers/" + urlEncode(trimmedHost) + "/json", DOCKER_API_TIMEOUT);
            if (resp.statusCode() == 200) {
                return parseJson(resp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
            }
        }
        DockerHttpResponse listResp = dockerClient.get(
                socketEndpoint, "/containers/json?all=true", DOCKER_API_TIMEOUT);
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
                            socketEndpoint, "/containers/" + urlEncode(id) + "/json", DOCKER_API_TIMEOUT);
                    if (inspectResp.statusCode() == 200) {
                        return parseJson(inspectResp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
                    }
                }
            }
        }
        return inspectAppServiceCandidate(socketEndpoint, list);
    }

    private JsonNode inspectAppServiceCandidate(String socketEndpoint, JsonNode containerList) throws IOException {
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
                    socketEndpoint, "/containers/" + urlEncode(selectedId) + "/json", DOCKER_API_TIMEOUT);
            if (inspectResp.statusCode() == 200) {
                return parseJson(inspectResp.bodyText(), 15, "DOCKER_INSPECT_FAILED");
            }
        }
        throw new UpgradeFailureException(15, "DOCKER_SELF_CONTAINER_NOT_FOUND",
                messages.get("updates.upgrade.error.docker_self_not_found"));
    }

    private void replaceSiblingWorkerIfPresent(
            String socketEndpoint,
            String appId,
            String composeProject,
            String targetImage,
            String jobSuffix) throws IOException {
        DockerHttpResponse listResp = dockerClient.get(socketEndpoint, "/containers/json?all=true", DOCKER_API_TIMEOUT);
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
            replaceWorkerContainer(socketEndpoint, id, targetImage, jobSuffix);
        }
    }

    private void replaceWorkerContainer(String socketEndpoint, String id, String targetImage, String jobSuffix)
            throws IOException {
        String encodedOldId = urlEncode(id);
        DockerHttpResponse inspectResp = dockerClient.get(
                socketEndpoint, "/containers/" + encodedOldId + "/json", DOCKER_API_TIMEOUT);
        if (inspectResp.statusCode() != 200) {
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_inspect_failed", inspectResp.statusCode()));
        }
        JsonNode workerInspect = parseJson(inspectResp.bodyText(), 75, "DOCKER_WORKER_REPLACE_FAILED");
        String workerName = stripLeadingSlash(workerInspect.path("Name").asString(""));
        String workerCreateJson = buildReplacementContainerJson(workerInspect, targetImage);

        DockerHttpResponse stopResp = dockerClient.post(
                socketEndpoint, "/containers/" + encodedOldId + "/stop?t=15", "", DOCKER_API_TIMEOUT);
        if (stopResp.statusCode() >= 400 && stopResp.statusCode() != 304) {
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_stop_failed", stopResp.statusCode()));
        }

        boolean renamed = false;
        if (!workerName.isBlank()) {
            String backupName = workerName + "-backup-" + jobSuffix;
            DockerHttpResponse renameResp = dockerClient.post(
                    socketEndpoint, "/containers/" + encodedOldId + "/rename?name=" + urlEncode(backupName),
                    "", DOCKER_API_TIMEOUT);
            if (renameResp.statusCode() >= 400) {
                restoreOldWorkerQuietly(socketEndpoint, encodedOldId, "");
                throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                        messages.get("updates.upgrade.error.docker_worker_rename_failed", renameResp.statusCode()));
            }
            renamed = true;
        }

        String createPath = workerName.isBlank()
                ? "/containers/create"
                : "/containers/create?name=" + urlEncode(workerName);
        DockerHttpResponse createResp = dockerClient.post(
                socketEndpoint, createPath, workerCreateJson, DOCKER_API_TIMEOUT);
        if (createResp.statusCode() >= 400) {
            restoreOldWorkerQuietly(socketEndpoint, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_recreate_failed", createResp.statusCode()));
        }

        String newWorkerId = parseJson(createResp.bodyText(), 75, "DOCKER_WORKER_REPLACE_FAILED")
                .path("Id").asString("").strip();
        if (newWorkerId.isBlank()) {
            restoreOldWorkerQuietly(socketEndpoint, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_empty_id"));
        }

        String encodedNewWorkerId = urlEncode(newWorkerId);
        DockerHttpResponse startResp = dockerClient.post(
                socketEndpoint, "/containers/" + encodedNewWorkerId + "/start", "", DOCKER_API_TIMEOUT);
        if (startResp.statusCode() >= 400 && startResp.statusCode() != 304) {
            deleteContainerQuietly(socketEndpoint, encodedNewWorkerId);
            restoreOldWorkerQuietly(socketEndpoint, encodedOldId, renamed ? workerName : "");
            throw new UpgradeFailureException(75, "DOCKER_WORKER_REPLACE_FAILED",
                    messages.get("updates.upgrade.error.docker_worker_start_failed", startResp.statusCode()));
        }

        DockerHttpResponse deleteResp = dockerClient.delete(
                socketEndpoint, "/containers/" + encodedOldId, DOCKER_API_TIMEOUT);
        if (deleteResp.statusCode() >= 400 && deleteResp.statusCode() != 404) {
            LOG.warn("Failed to remove backup worker container {} after successful replacement: HTTP {}",
                    id, deleteResp.statusCode());
        }
    }

    private void spawnAppReplacementHelper(
            String socketEndpoint,
            String targetImage,
            String appId,
            String appName,
            JsonNode appInspect,
            String appReplacementJson,
            String jobSuffix) throws IOException {
        boolean remote = UnixSocketDockerClient.isRemoteEndpoint(socketEndpoint);
        Map<String, Object> hostConfig = new LinkedHashMap<>();
        hostConfig.put("AutoRemove", true);

        String encodedAppId = urlEncode(appId);
        String encodedAppName = appName.isBlank() ? "" : urlEncode(appName);
        String encodedBackupName = appName.isBlank() ? "" : urlEncode(appName + "-backup-" + jobSuffix);

        List<String> env = new ArrayList<>();
        env.add("APP_CONTAINER_ID=" + encodedAppId);
        env.add("APP_CONTAINER_NAME=" + encodedAppName);
        env.add("APP_BACKUP_NAME=" + encodedBackupName);
        env.add("APP_CREATE_PAYLOAD=" + appReplacementJson);

        Map<String, Object> helperPayload = new LinkedHashMap<>();
        helperPayload.put("Image", targetImage);
        helperPayload.put("Entrypoint", List.of("sh", "-c"));
        helperPayload.put("Cmd", List.of(HELPER_SCRIPT));
        String appUser = appInspect.path("Config").path("User").asString("").strip();
        if (!appUser.isEmpty()) {
            helperPayload.put("User", appUser);
        }

        if (remote) {
            env.add("DOCKER_API_URL=" + UnixSocketDockerClient.parseRemoteEndpoint(socketEndpoint));
            Map<String, Object> networkingConfig = buildNetworkingConfig(appInspect);
            if (networkingConfig != null) {
                helperPayload.put("NetworkingConfig", networkingConfig);
            }
        } else {
            String hostSocketPath = resolveHostSocketPath(appInspect, socketEndpoint);
            hostConfig.put("Binds", List.of(hostSocketPath + ":/var/run/docker.sock"));
            JsonNode groupAdd = appInspect.path("HostConfig").path("GroupAdd");
            if (groupAdd.isArray() && !groupAdd.isEmpty()) {
                hostConfig.put("GroupAdd", groupAdd);
            }
        }

        helperPayload.put("Env", env);
        helperPayload.put("HostConfig", hostConfig);

        String helperJson = serializeJson(helperPayload);
        String helperName = "humite-upgrade-helper-" + jobSuffix;
        DockerHttpResponse createResp = dockerClient.post(
                socketEndpoint, "/containers/create?name=" + urlEncode(helperName), helperJson, DOCKER_API_TIMEOUT);
        if (createResp.statusCode() == 409) {
            deleteContainerQuietly(socketEndpoint, urlEncode(helperName));
            createResp = dockerClient.post(
                    socketEndpoint, "/containers/create?name=" + urlEncode(helperName), helperJson, DOCKER_API_TIMEOUT);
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
                socketEndpoint, "/containers/" + encodedHelperId + "/start", "", DOCKER_API_TIMEOUT);
        if (startResp.statusCode() >= 400 && startResp.statusCode() != 304) {
            deleteContainerQuietly(socketEndpoint, encodedHelperId);
            throw new UpgradeFailureException(95, "DOCKER_HELPER_SPAWN_FAILED",
                    messages.get("updates.upgrade.error.docker_helper_start_failed", startResp.statusCode()));
        }
    }

    private void restoreOldWorkerQuietly(String socketEndpoint, String encodedOldId, String originalName) {
        try {
            if (originalName != null && !originalName.isBlank()) {
                dockerClient.post(
                        socketEndpoint,
                        "/containers/" + encodedOldId + "/rename?name=" + urlEncode(originalName),
                        "",
                        DOCKER_API_TIMEOUT);
            }
            dockerClient.post(socketEndpoint, "/containers/" + encodedOldId + "/start", "", DOCKER_API_TIMEOUT);
        } catch (IOException ex) {
            LOG.warn("Failed to restore previous worker container during rollback", ex);
        }
    }

    private void deleteContainerQuietly(String socketEndpoint, String encodedId) {
        try {
            dockerClient.delete(socketEndpoint, "/containers/" + encodedId + "?force=true", DOCKER_API_TIMEOUT);
        } catch (IOException ex) {
            LOG.debug("Failed to clean up container {}", encodedId, ex);
        }
    }

    private String buildReplacementContainerJson(JsonNode inspect, String targetImage) {
        JsonNode config = inspect.path("Config");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("Image", targetImage);
        copyEnvFilteringVersionOverride(config, payload);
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

        Map<String, Object> networkingConfig = buildNetworkingConfig(inspect);
        if (networkingConfig != null) {
            payload.put("NetworkingConfig", networkingConfig);
        }
        return serializeJson(payload);
    }

    private static Map<String, Object> buildNetworkingConfig(JsonNode inspect) {
        JsonNode networks = inspect.path("NetworkSettings").path("Networks");
        if (!networks.isObject() || networks.isEmpty()) {
            return null;
        }
        Map<String, Object> endpoints = new LinkedHashMap<>();
        networks.properties().forEach(entry -> {
            Map<String, Object> endpoint = new LinkedHashMap<>();
            JsonNode aliases = entry.getValue().path("Aliases");
            if (aliases.isArray()) {
                endpoint.put("Aliases", aliases);
            }
            endpoints.put(entry.getKey(), endpoint);
        });
        return Map.of("EndpointsConfig", endpoints);
    }

    private String extractDockerErrorMessage(String bodyText) {
        if (bodyText == null || bodyText.isBlank()) {
            return null;
        }
        String candidate = null;
        for (String line : bodyText.split("\\R")) {
            String trimmed = line.strip();
            if (trimmed.isEmpty()) {
                continue;
            }
            try {
                JsonNode node = json.readTree(trimmed);
                if (node.hasNonNull("error") || node.hasNonNull("errorDetail")) {
                    return node.path("error").asString(node.path("errorDetail").path("message").asString(""));
                }
                if (node.hasNonNull("message")) {
                    candidate = node.path("message").asString("");
                }
            } catch (JacksonException ignored) {
                // Ignore non-JSON error lines
            }
        }
        return candidate != null && !candidate.isBlank() ? candidate : null;
    }

    private static String firstNonBlank(String primary, String secondary) {
        if (primary != null && !primary.isBlank()) {
            return primary;
        }
        if (secondary != null && !secondary.isBlank()) {
            return secondary;
        }
        return null;
    }

    private static boolean isTagNotFoundError(String message) {
        if (message == null || message.isBlank()) {
            return false;
        }
        String lower = message.toLowerCase(Locale.ROOT);
        return lower.contains("manifest unknown")
                || lower.contains("not found")
                || lower.contains("no such image");
    }

    private static boolean isTransientPullError(String message) {
        if (message == null || message.isBlank()) {
            return false;
        }
        String lower = message.toLowerCase(Locale.ROOT);
        return lower.contains("timeout")
                || lower.contains("timed out")
                || lower.contains("temporary")
                || lower.contains("connection reset")
                || lower.contains("eof")
                || lower.contains("502")
                || lower.contains("503")
                || lower.contains("504");
    }

    private final class PullProgressConsumer {
        private final String targetImage;
        private final UpgradeProgressTracker tracker;
        private final Map<String, long[]> layerBytes = new LinkedHashMap<>();
        private int lastReportedPercent = PULL_PROGRESS_START;
        private String errorMessage;

        private PullProgressConsumer(String targetImage, UpgradeProgressTracker tracker) {
            this.targetImage = targetImage;
            this.tracker = tracker;
        }

        private void onLine(String line) {
            if (line == null || line.isBlank()) {
                return;
            }
            try {
                JsonNode node = json.readTree(line.strip());
                if (node.hasNonNull("error") || node.hasNonNull("errorDetail")) {
                    if (errorMessage == null) {
                        errorMessage = node.path("error").asString(node.path("errorDetail").path("message")
                                .asString(messages.get("updates.upgrade.error.docker_pull_failed")));
                    }
                    return;
                }
                JsonNode detail = node.path("progressDetail");
                long current = detail.path("current").asLong(-1L);
                long total = detail.path("total").asLong(-1L);
                if (total <= 0L || current < 0L) {
                    return;
                }
                String layerId = node.path("id").asString("");
                long clamped = Math.min(current, total);
                long[] pair = layerBytes.computeIfAbsent(layerId, ignored -> new long[2]);
                pair[0] = Math.max(pair[0], clamped);
                pair[1] = Math.max(pair[1], total);
                long totalCurrent = 0L;
                long totalBytes = 0L;
                for (long[] entry : layerBytes.values()) {
                    totalCurrent += entry[0];
                    totalBytes += entry[1];
                }
                if (totalBytes <= 0L) {
                    return;
                }
                int pct = PULL_PROGRESS_START
                        + (int) ((totalCurrent * (PULL_PROGRESS_END - PULL_PROGRESS_START)) / totalBytes);
                pct = Math.max(lastReportedPercent, Math.min(PULL_PROGRESS_END, pct));
                if (pct >= lastReportedPercent + PULL_PROGRESS_MIN_STEP
                        || (pct == PULL_PROGRESS_END && pct > lastReportedPercent)) {
                    lastReportedPercent = pct;
                    tracker.advance(
                            UpgradeJobStatus.PULLING,
                            "PULLING",
                            pct,
                            messages.get("updates.upgrade.stage.pulling", targetImage)
                    );
                }
            } catch (JacksonException ignored) {
                // Ignore non-JSON status lines in pull stream
            }
        }

        private String errorMessage() {
            return errorMessage;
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

    private static void copyEnvFilteringVersionOverride(JsonNode config, Map<String, Object> target) {
        JsonNode envNode = config.get("Env");
        if (envNode == null || !envNode.isArray()) {
            return;
        }
        List<String> filtered = new ArrayList<>();
        for (JsonNode item : envNode) {
            String entry = item.asString("");
            if (!entry.startsWith("HUMITE_UPDATES_CURRENT_VERSION=")) {
                filtered.add(entry);
            }
        }
        target.put("Env", filtered);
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
