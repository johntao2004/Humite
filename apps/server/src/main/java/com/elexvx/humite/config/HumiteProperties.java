package com.elexvx.humite.config;

import java.time.Duration;
import java.util.List;
import java.util.Locale;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;

// 集中绑定运行配置；空值默认值不是对所有显式配置值的完整校验。
// Central runtime configuration binding; null defaults are not full validation of every supplied value.
@ConfigurationProperties("humite")
public record HumiteProperties(
        String publicBaseUrl,
        Duration fileOperationPreviewTtl,
        Duration fileLeaseTimeout,
        Retention retention,
        Scan scan,
        Storage storage,
        Worker worker,
        Upload upload,
        Fonts fonts,
        MetadataProviders metadataProviders,
        Ai ai,
        Updates updates) {

    @ConstructorBinding
    public HumiteProperties {
        fileOperationPreviewTtl = fileOperationPreviewTtl == null ? Duration.ofMinutes(5) : fileOperationPreviewTtl;
        fileLeaseTimeout = fileLeaseTimeout == null ? Duration.ofSeconds(30) : fileLeaseTimeout;
        retention = retention == null ? new Retention(Duration.ofDays(30), Duration.ofDays(30)) : retention;
        scan = scan == null ? new Scan(500, Duration.ofMinutes(5)) : scan;
        storage = storage == null ? new Storage(List.of()) : storage;
        worker = worker == null ? new Worker(Duration.ofSeconds(1)) : worker;
        upload = upload == null ? new Upload(2L * 1024 * 1024 * 1024, 20, Duration.ofHours(24), 20L * 1024 * 1024) : upload;
        fonts = fonts == null ? new Fonts("/var/lib/humite/fonts", 25L * 1024 * 1024) : fonts;
        metadataProviders = metadataProviders == null ? new MetadataProviders(true) : metadataProviders;
        ai = ai == null ? new Ai(false, true, 4, Duration.ofSeconds(20), List.of(), "") : ai;
        updates = updates == null ? new Updates(null, null, null, null, null, null, null, null, null, null, null, null) : updates;
    }

    public HumiteProperties(
            String publicBaseUrl,
            Duration fileOperationPreviewTtl,
            Duration fileLeaseTimeout,
            Retention retention,
            Scan scan,
            Storage storage,
            Worker worker,
            Upload upload,
            Fonts fonts,
            MetadataProviders metadataProviders,
            Ai ai) {
        this(publicBaseUrl, fileOperationPreviewTtl, fileLeaseTimeout, retention, scan, storage, worker,
                upload, fonts, metadataProviders, ai, null);
    }

    public record Retention(Duration recycleBin, Duration fileVersions) {}
    public record Scan(int batchSize, Duration interval) {}
    public record Storage(List<ConfiguredRoot> roots) {
        public Storage { roots = roots == null ? List.of() : List.copyOf(roots); }
    }
    public record ConfiguredRoot(String name, String path) {}
    public record Worker(Duration pollDelay) {}
    public record Upload(long maxFileSize, int maxBatchFiles, Duration retention, long maxCoverSize) {}
    public record Fonts(String storagePath, long maxFileSize) {}
    public record MetadataProviders(boolean openLibraryEnabled) {}

    public record Ai(boolean enabled, boolean autoMatch, int maxCandidates, Duration timeout, List<AiProvider> providers,
                     String settingsEncryptionKey) {
        public Ai {
            maxCandidates = maxCandidates <= 0 ? 4 : Math.min(maxCandidates, 10);
            timeout = timeout == null ? Duration.ofSeconds(20) : timeout;
            providers = providers == null ? List.of() : List.copyOf(providers);
            settingsEncryptionKey = settingsEncryptionKey == null ? "" : settingsEncryptionKey.strip();
        }
    }

    public record AiProvider(String id, String label, AiProviderType type, boolean enabled,
                             String baseUrl, String apiKey, String model) {
        public AiProvider {
            id = id == null ? "" : id.strip();
            label = label == null || label.isBlank() ? id : label.strip();
            type = type == null ? AiProviderType.OPENAI_COMPATIBLE : type;
            baseUrl = baseUrl == null ? "" : baseUrl.strip();
            apiKey = apiKey == null ? "" : apiKey.strip();
            model = model == null ? "" : model.strip();
        }
    }

    public enum AiProviderType { OPENAI_COMPATIBLE, ANTHROPIC, GEMINI }

    public record Updates(
            String githubOwner,
            String githubRepo,
            String githubApiBaseUrl,
            String githubToken,
            String manifestUrl,
            String currentVersion,
            String dockerImage,
            Duration requestTimeout,
            Duration dockerPullTimeout,
            Duration autoCheckPollDelay,
            String upgradeMode,
            String upgradeCommand,
            String dockerSocketPath,
            String runtimeOverride) {

        private static final String DEFAULT_GITHUB_API_BASE_URL = "https://api.github.com";
        private static final String DEFAULT_DOCKER_IMAGE = "ghcr.io/johntao2004/humite";
        private static final Duration DEFAULT_REQUEST_TIMEOUT = Duration.ofSeconds(10);
        private static final Duration DEFAULT_DOCKER_PULL_TIMEOUT = Duration.ofMinutes(15);
        private static final Duration DEFAULT_POLL_DELAY = Duration.ofMinutes(15);

        public Updates(
                String githubOwner,
                String githubRepo,
                String githubApiBaseUrl,
                String githubToken,
                String currentVersion,
                String dockerImage,
                Duration requestTimeout,
                Duration autoCheckPollDelay,
                String upgradeMode,
                String upgradeCommand,
                String dockerSocketPath,
                String runtimeOverride) {
            this(
                    githubOwner,
                    githubRepo,
                    githubApiBaseUrl,
                    githubToken,
                    null,
                    currentVersion,
                    dockerImage,
                    requestTimeout,
                    null,
                    autoCheckPollDelay,
                    upgradeMode,
                    upgradeCommand,
                    dockerSocketPath,
                    runtimeOverride
            );
        }

        @ConstructorBinding
        public Updates {
            githubOwner = isBlank(githubOwner) ? "johntao2004" : githubOwner.strip();
            githubRepo = isBlank(githubRepo) ? "Humite" : githubRepo.strip();
            String normalizedApiBaseUrl = isBlank(githubApiBaseUrl)
                    ? ""
                    : stripTrailingSlashes(githubApiBaseUrl.strip());
            githubApiBaseUrl = normalizedApiBaseUrl.isEmpty()
                    ? DEFAULT_GITHUB_API_BASE_URL
                    : normalizedApiBaseUrl;
            githubToken = githubToken == null ? "" : githubToken.strip();
            manifestUrl = manifestUrl == null ? "" : manifestUrl.strip();
            currentVersion = currentVersion == null ? "" : currentVersion.strip();
            dockerImage = isBlank(dockerImage)
                    ? DEFAULT_DOCKER_IMAGE
                    : normalizeDockerRepository(dockerImage.strip());
            requestTimeout = requestTimeout == null || requestTimeout.isZero() || requestTimeout.isNegative()
                    ? DEFAULT_REQUEST_TIMEOUT
                    : requestTimeout;
            dockerPullTimeout = dockerPullTimeout == null || dockerPullTimeout.isZero() || dockerPullTimeout.isNegative()
                    ? DEFAULT_DOCKER_PULL_TIMEOUT
                    : dockerPullTimeout;
            autoCheckPollDelay = autoCheckPollDelay == null || autoCheckPollDelay.isZero() || autoCheckPollDelay.isNegative()
                    ? DEFAULT_POLL_DELAY
                    : autoCheckPollDelay;
            upgradeMode = isBlank(upgradeMode) ? "auto" : upgradeMode.strip().toLowerCase(Locale.ROOT);
            upgradeCommand = upgradeCommand == null ? "" : upgradeCommand.strip();
            dockerSocketPath = isBlank(dockerSocketPath) ? "/var/run/docker.sock" : dockerSocketPath.strip();
            runtimeOverride = runtimeOverride == null ? "" : runtimeOverride.strip().toLowerCase(Locale.ROOT);
        }

        public String dockerImageWithTag(String targetTag) {
            String tag = isBlank(targetTag) ? "latest" : targetTag.strip();
            return dockerImage + ":" + tag;
        }

        private static boolean isBlank(String value) {
            return value == null || value.isBlank();
        }

        private static String stripTrailingSlashes(String value) {
            int end = value.length();
            while (end > 0 && value.charAt(end - 1) == '/') {
                end--;
            }
            return end == 0 ? "" : value.substring(0, end);
        }

        private static String normalizeDockerRepository(String raw) {
            String candidate = raw == null ? "" : raw.strip();
            if (candidate.isEmpty()) {
                return DEFAULT_DOCKER_IMAGE;
            }
            int digestIdx = candidate.indexOf('@');
            if (digestIdx >= 0) {
                candidate = candidate.substring(0, digestIdx);
            }
            candidate = stripTrailingSlashes(candidate);
            if (candidate.isEmpty()) {
                return DEFAULT_DOCKER_IMAGE;
            }
            int lastSlash = candidate.lastIndexOf('/');
            int tagColon = candidate.indexOf(':', lastSlash + 1);
            if (tagColon > lastSlash) {
                String afterColon = candidate.substring(tagColon + 1);
                if (lastSlash < 0 && !afterColon.isEmpty() && isAllDigits(afterColon)) {
                    return DEFAULT_DOCKER_IMAGE;
                }
                candidate = candidate.substring(0, tagColon);
            }
            candidate = stripTrailingSlashes(candidate);
            if (candidate.isEmpty()
                    || candidate.startsWith("/")
                    || candidate.contains("//")
                    || candidate.chars().anyMatch(Character::isWhitespace)) {
                return DEFAULT_DOCKER_IMAGE;
            }
            return candidate;
        }

        private static boolean isAllDigits(String value) {
            for (int i = 0; i < value.length(); i++) {
                if (!Character.isDigit(value.charAt(i))) {
                    return false;
                }
            }
            return true;
        }
    }
}
