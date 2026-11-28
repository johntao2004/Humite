package com.elexvx.humite.updates;

import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Clean-room GitHub Releases API client supporting ETag caching, channel filtering, and resilient error handling.
 */
@Component
public class GitHubReleaseClient {
    static final int MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final int RELEASES_PAGE_SIZE = 30;
    private static final int MAX_RELEASES_PAGES = 5;
    private static final int MAX_ETAG_LENGTH = 255;
    private static final int MAX_TAG_LENGTH = 100;
    private static final String GITHUB_API_VERSION = "2022-11-28";
    private static final Pattern LINK_TARGET_PATTERN = Pattern.compile("^\\s*<([^>]+)>\\s*(.*)$");

    private final HumiteProperties properties;
    private final ObjectMapper json;
    private final HttpClient http;
    private final Clock clock;

    public enum FetchStatus {
        OK,
        NOT_MODIFIED,
        RATE_LIMITED,
        TIMEOUT,
        UNAVAILABLE,
        INVALID_RESPONSE
    }

    public record RemoteRelease(
            String tagName,
            SemVer version,
            String name,
            String body,
            String htmlUrl,
            boolean prerelease,
            OffsetDateTime publishedAt) {
    }

    public record FetchOutcome(
            FetchStatus status,
            String etag,
            RemoteRelease latestRelease,
            String errorCode,
            String errorDetail,
            OffsetDateTime rateLimitResetAt) {

        static FetchOutcome error(FetchStatus status, String etag, String errorCode, String errorDetail) {
            return new FetchOutcome(status, etag, null, errorCode, errorDetail, null);
        }

        static FetchOutcome error(
                FetchStatus status,
                String etag,
                String errorCode,
                String errorDetail,
                OffsetDateTime rateLimitResetAt) {
            return new FetchOutcome(status, etag, null, errorCode, errorDetail, rateLimitResetAt);
        }
    }

    @Autowired
    public GitHubReleaseClient(HumiteProperties properties, ObjectMapper json) {
        this(
                properties,
                json,
                HttpClient.newBuilder()
                        .connectTimeout(properties.updates().requestTimeout())
                        .followRedirects(HttpClient.Redirect.NEVER)
                        .build(),
                Clock.systemUTC()
        );
    }

    GitHubReleaseClient(HumiteProperties properties, ObjectMapper json, HttpClient http, Clock clock) {
        this.properties = properties;
        this.json = json;
        this.http = http;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    public FetchOutcome fetchLatest(UpdateChannel channel, String previousEtag) {
        UpdateChannel targetChannel = channel == null ? UpdateChannel.STABLE : channel;
        HumiteProperties.Updates cfg = properties.updates();
        Optional<URI> targetUriOpt = buildReleasesUri(cfg);
        if (targetUriOpt.isEmpty()) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, previousEtag,
                    "GITHUB_CONFIG_INVALID", "GitHub Releases API base URL or repository is invalid");
        }
        URI targetUri = targetUriOpt.get();

        String validPreviousEtag = validatePreviousEtag(previousEtag).orElse(null);
        Optional<FetchOutcome> tokenError = validateTokenHeader(targetUri, cfg.githubToken(), validPreviousEtag);
        if (tokenError.isPresent()) {
            return tokenError.get();
        }

        try {
            PageResult page1 = fetchPage(targetUri, cfg, validPreviousEtag, validPreviousEtag);
            if (page1.terminalOutcome() != null) {
                return page1.terminalOutcome();
            }
            if (page1.root() == null || !page1.root().isArray()) {
                return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, validPreviousEtag,
                        "GITHUB_INVALID_PAYLOAD", "Expected JSON array from GitHub Releases API");
            }

            String page1Etag = boundEtag(page1.etag()).orElse(null);
            Optional<RemoteRelease> best = selectLatestRelease(page1.root(), targetChannel);
            int firstPageCount = page1.root().size();

            if (best.isEmpty()) {
                PageScanResult scanResult = fetchAdditionalPages(
                        page1, targetUri, cfg, targetChannel, validPreviousEtag);
                if (scanResult.terminalOutcome() != null) {
                    return scanResult.terminalOutcome();
                }
                best = Optional.ofNullable(scanResult.bestRelease());
            }

            if (best.isEmpty() && targetChannel == UpdateChannel.STABLE && firstPageCount >= RELEASES_PAGE_SIZE) {
                PageScanResult fallbackResult = fetchLatestStableFallback(cfg, validPreviousEtag);
                if (fallbackResult.terminalOutcome() != null) {
                    return fallbackResult.terminalOutcome();
                }
                best = Optional.ofNullable(fallbackResult.bestRelease());
            }

            return new FetchOutcome(FetchStatus.OK, page1Etag, best.orElse(null), null, null, null);
        } catch (HttpTimeoutException ex) {
            return FetchOutcome.error(FetchStatus.TIMEOUT, validPreviousEtag,
                    "GITHUB_TIMEOUT", "Request to GitHub Releases API timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, validPreviousEtag,
                    "GITHUB_INTERRUPTED", "GitHub release check was interrupted");
        } catch (JacksonException ex) {
            return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, validPreviousEtag,
                    "GITHUB_INVALID_JSON", "Failed to parse GitHub Releases JSON payload");
        } catch (IOException ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, validPreviousEtag, "GITHUB_UNREACHABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Failed to reach GitHub Releases API"));
        } catch (Exception ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, validPreviousEtag, "GITHUB_UNAVAILABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "GitHub release check failed"));
        }
    }

    private Optional<FetchOutcome> validateTokenHeader(URI targetUri, String token, String validPreviousEtag) {
        if (token == null || token.isBlank()) {
            return Optional.empty();
        }
        try {
            HttpRequest.newBuilder(targetUri).header("Authorization", "Bearer " + token);
            return Optional.empty();
        } catch (IllegalArgumentException ex) {
            return Optional.of(FetchOutcome.error(
                    FetchStatus.UNAVAILABLE,
                    validPreviousEtag,
                    "GITHUB_CONFIG_INVALID",
                    "GitHub API credentials contain invalid HTTP header characters"));
        }
    }

    private PageScanResult fetchAdditionalPages(
            PageResult page1,
            URI targetUri,
            HumiteProperties.Updates cfg,
            UpdateChannel targetChannel,
            String validPreviousEtag) throws IOException, InterruptedException {
        Optional<RemoteRelease> best = Optional.empty();
        int pagesFetched = 1;
        HttpHeaders currentHeaders = page1.headers();
        URI currentUri = targetUri;

        while (best.isEmpty() && pagesFetched < MAX_RELEASES_PAGES) {
            Optional<URI> nextUri = parseNextLinkUri(currentHeaders, currentUri);
            if (nextUri.isEmpty()) {
                break;
            }
            PageResult nextPage = fetchPage(nextUri.get(), cfg, null, validPreviousEtag);
            if (nextPage.terminalOutcome() != null) {
                return PageScanResult.terminal(nextPage.terminalOutcome());
            }
            if (nextPage.root() == null || !nextPage.root().isArray()) {
                return PageScanResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE,
                        validPreviousEtag,
                        "GITHUB_INVALID_PAYLOAD",
                        "Expected JSON array from GitHub Releases API"));
            }
            best = pickHigher(best, selectLatestRelease(nextPage.root(), targetChannel));
            currentHeaders = nextPage.headers();
            currentUri = nextUri.get();
            pagesFetched++;
        }
        return PageScanResult.found(best.orElse(null));
    }

    private PageScanResult fetchLatestStableFallback(
            HumiteProperties.Updates cfg,
            String validPreviousEtag) throws IOException, InterruptedException {
        Optional<URI> latestUri = buildLatestReleaseUri(cfg);
        if (latestUri.isEmpty()) {
            return PageScanResult.found(null);
        }
        PageResult latestPage = fetchPage(latestUri.get(), cfg, null, validPreviousEtag);
        if (latestPage.terminalOutcome() != null) {
            if (!"GITHUB_HTTP_404".equals(latestPage.terminalOutcome().errorCode())) {
                return PageScanResult.terminal(latestPage.terminalOutcome());
            }
            return PageScanResult.found(null);
        }
        if (latestPage.root() != null && latestPage.root().isObject()) {
            return PageScanResult.found(parseReleaseObject(latestPage.root(), UpdateChannel.STABLE).orElse(null));
        }
        return PageScanResult.found(null);
    }

    private PageResult fetchPage(
            URI uri,
            HumiteProperties.Updates cfg,
            String ifNoneMatchEtag,
            String fallbackEtag) throws IOException, InterruptedException {
        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder(uri)
                .timeout(cfg.requestTimeout())
                .header("Accept", "application/vnd.github+json")
                .header("X-GitHub-Api-Version", GITHUB_API_VERSION)
                .header("User-Agent", "Humite-Update-Checker/1.0")
                .header("Accept-Encoding", "gzip, deflate")
                .GET();
        if (ifNoneMatchEtag != null && !ifNoneMatchEtag.isBlank()) {
            requestBuilder.header("If-None-Match", ifNoneMatchEtag);
        }
        String token = cfg.githubToken();
        if (token != null && !token.isBlank()) {
            requestBuilder.header("Authorization", "Bearer " + token);
        }

        HttpResponse<InputStream> response = http.send(requestBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
        try (InputStream bodyStream = response.body()) {
            int status = response.statusCode();
            if (status == 304) {
                String etag = boundEtag(response.headers().firstValue("etag").orElse(ifNoneMatchEtag)).orElse(null);
                return PageResult.terminal(new FetchOutcome(FetchStatus.NOT_MODIFIED, etag, null, null, null, null));
            }
            if (status == 429 || (status == 403 && isRateLimitResponse(response.headers()))) {
                OffsetDateTime resetAt = parseRateLimitReset(response.headers()).orElse(null);
                return PageResult.terminal(FetchOutcome.error(
                        FetchStatus.RATE_LIMITED, fallbackEtag,
                        "GITHUB_RATE_LIMITED", "GitHub API returned HTTP " + status, resetAt));
            }
            if (status != 200) {
                return PageResult.terminal(FetchOutcome.error(
                        FetchStatus.UNAVAILABLE, fallbackEtag,
                        "GITHUB_HTTP_" + status, "GitHub API returned HTTP " + status));
            }

            Optional<String> contentLength = response.headers().firstValue("content-length");
            if (contentLength.isPresent()) {
                try {
                    long declared = Long.parseLong(contentLength.get().strip());
                    if (declared > MAX_RESPONSE_BYTES) {
                        return PageResult.terminal(FetchOutcome.error(
                                FetchStatus.INVALID_RESPONSE, fallbackEtag,
                                "GITHUB_RESPONSE_TOO_LARGE", "GitHub response exceeded size limit"));
                    }
                } catch (NumberFormatException ignored) {
                    // Ignore malformed Content-Length header and enforce bounded stream read below.
                }
            }

            Optional<byte[]> rawBytes = readBounded(bodyStream);
            if (rawBytes.isEmpty()) {
                return PageResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_RESPONSE_TOO_LARGE", "GitHub response exceeded size limit"));
            }
            Optional<byte[]> decodedBytes;
            try {
                decodedBytes = decodePayload(rawBytes.get(), response.headers());
            } catch (IOException ex) {
                return PageResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE,
                        fallbackEtag,
                        "GITHUB_INVALID_PAYLOAD",
                        sanitizeMessage(ex.getMessage(), cfg.githubToken(),
                                "Failed to decode GitHub Releases payload")));
            }
            if (decodedBytes.isEmpty()) {
                return PageResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_RESPONSE_TOO_LARGE", "Decoded GitHub response exceeded size limit"));
            }

            JsonNode root = json.readTree(new String(decodedBytes.get(), StandardCharsets.UTF_8));
            String etag = response.headers().firstValue("etag").orElse(null);
            return PageResult.page(root, etag, response.headers());
        }
    }

    private record PageResult(
            FetchOutcome terminalOutcome,
            JsonNode root,
            String etag,
            HttpHeaders headers) {

        private static PageResult terminal(FetchOutcome outcome) {
            return new PageResult(outcome, null, null, null);
        }

        private static PageResult page(JsonNode root, String etag, HttpHeaders headers) {
            return new PageResult(null, root, etag, headers);
        }
    }

    private record PageScanResult(FetchOutcome terminalOutcome, RemoteRelease bestRelease) {
        private static PageScanResult terminal(FetchOutcome outcome) {
            return new PageScanResult(outcome, null);
        }

        private static PageScanResult found(RemoteRelease release) {
            return new PageScanResult(null, release);
        }
    }

    private static Optional<String> validatePreviousEtag(String previousEtag) {
        if (previousEtag == null || previousEtag.isBlank()) {
            return Optional.empty();
        }
        String stripped = previousEtag.strip();
        try {
            HttpRequest.newBuilder(URI.create("https://example.com")).header("If-None-Match", stripped);
            return Optional.of(stripped);
        } catch (IllegalArgumentException ignored) {
            return Optional.empty();
        }
    }

    private static Optional<String> boundEtag(String etag) {
        if (etag == null || etag.isBlank() || etag.length() > MAX_ETAG_LENGTH) {
            return Optional.empty();
        }
        return Optional.of(etag);
    }

    private static Optional<URI> buildReleasesUri(HumiteProperties.Updates cfg) {
        return buildRepoUri(cfg, "/releases?per_page=" + RELEASES_PAGE_SIZE);
    }

    private static Optional<URI> buildLatestReleaseUri(HumiteProperties.Updates cfg) {
        return buildRepoUri(cfg, "/releases/latest");
    }

    private static Optional<URI> buildRepoUri(HumiteProperties.Updates cfg, String suffix) {
        if (cfg == null || cfg.githubApiBaseUrl().isBlank()
                || cfg.githubOwner().isBlank() || cfg.githubRepo().isBlank()) {
            return Optional.empty();
        }
        try {
            URI base = URI.create(cfg.githubApiBaseUrl());
            String scheme = base.getScheme();
            if ((!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme))
                    || base.getHost() == null || base.getHost().isBlank()) {
                return Optional.empty();
            }
            String owner = URLEncoder.encode(cfg.githubOwner(), StandardCharsets.UTF_8);
            String repo = URLEncoder.encode(cfg.githubRepo(), StandardCharsets.UTF_8);
            return Optional.of(URI.create(cfg.githubApiBaseUrl() + "/repos/" + owner + "/" + repo + suffix));
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
    }

    private static Optional<URI> parseNextLinkUri(HttpHeaders headers, URI currentUri) {
        if (headers == null || currentUri == null) {
            return Optional.empty();
        }
        for (String headerVal : headers.allValues("link")) {
            if (headerVal == null || headerVal.isBlank()) {
                continue;
            }
            for (String segment : headerVal.split(",(?=\\s*<)")) {
                Matcher matcher = LINK_TARGET_PATTERN.matcher(segment);
                if (!matcher.matches()) {
                    continue;
                }
                String urlPart = matcher.group(1).strip();
                String params = matcher.group(2);
                if (!hasNextRel(params)) {
                    continue;
                }
                try {
                    URI resolved = currentUri.resolve(urlPart);
                    if (Objects.equals(currentUri.getScheme(), resolved.getScheme())
                            && Objects.equals(currentUri.getHost(), resolved.getHost())
                            && currentUri.getPort() == resolved.getPort()) {
                        return Optional.of(resolved);
                    }
                } catch (IllegalArgumentException ignored) {
                    // Ignore malformed Link URI
                }
            }
        }
        return Optional.empty();
    }

    private static boolean hasNextRel(String params) {
        if (params == null || params.isBlank()) {
            return false;
        }
        for (String part : params.split(";")) {
            String trimmed = part.strip().toLowerCase(Locale.ROOT);
            if (!trimmed.startsWith("rel=")) {
                continue;
            }
            String relValue = trimmed.substring(4).strip();
            if ((relValue.startsWith("\"") && relValue.endsWith("\"") && relValue.length() >= 2)
                    || (relValue.startsWith("'") && relValue.endsWith("'") && relValue.length() >= 2)) {
                relValue = relValue.substring(1, relValue.length() - 1);
            }
            for (String token : relValue.split("\\s+")) {
                if ("next".equals(token)) {
                    return true;
                }
            }
        }
        return false;
    }

    private static Optional<RemoteRelease> pickHigher(
            Optional<RemoteRelease> first,
            Optional<RemoteRelease> second) {
        if (first.isEmpty()) {
            return second;
        }
        if (second.isEmpty()) {
            return first;
        }
        return second.get().version().isNewerThan(first.get().version()) ? second : first;
    }

    private static Optional<byte[]> readBounded(InputStream inputStream) throws IOException {
        if (inputStream == null) {
            return Optional.of(new byte[0]);
        }
        byte[] bytes = inputStream.readNBytes(MAX_RESPONSE_BYTES + 1);
        return bytes.length > MAX_RESPONSE_BYTES ? Optional.empty() : Optional.of(bytes);
    }

    private static Optional<byte[]> decodePayload(byte[] rawBytes, HttpHeaders headers) throws IOException {
        String encoding = headers.firstValue("content-encoding").orElse("").strip().toLowerCase(Locale.ROOT);
        if (encoding.isEmpty() || "identity".equals(encoding)) {
            return Optional.of(rawBytes);
        }
        try (InputStream decoded = switch (encoding) {
            case "gzip" -> new GZIPInputStream(new ByteArrayInputStream(rawBytes));
            case "deflate" -> new InflaterInputStream(new ByteArrayInputStream(rawBytes));
            default -> throw new IOException("Unsupported content-encoding: " + encoding);
        }) {
            return readBounded(decoded);
        }
    }

    private static Optional<RemoteRelease> selectLatestRelease(JsonNode arrayNode, UpdateChannel channel) {
        Optional<RemoteRelease> best = Optional.empty();
        for (JsonNode item : arrayNode) {
            best = pickHigher(best, parseReleaseObject(item, channel));
        }
        return best;
    }

    private static Optional<RemoteRelease> parseReleaseObject(JsonNode item, UpdateChannel channel) {
        if (item == null || !item.isObject() || item.path("draft").asBoolean(false)) {
            return Optional.empty();
        }
        String tagName = item.path("tag_name").asString("").strip();
        if (tagName.isEmpty() || tagName.length() > MAX_TAG_LENGTH) {
            return Optional.empty();
        }
        Optional<SemVer> parsed = SemVer.tryParse(tagName);
        if (parsed.isEmpty()) {
            return Optional.empty();
        }
        SemVer version = parsed.get();
        if (version.normalized().length() > MAX_TAG_LENGTH) {
            return Optional.empty();
        }
        boolean jsonPrerelease = item.path("prerelease").asBoolean(false);
        boolean effectivePrerelease = jsonPrerelease || version.isPrerelease();
        if (channel == UpdateChannel.STABLE && effectivePrerelease) {
            return Optional.empty();
        }

        String name = blankToOptional(item.path("name").asString(null)).orElse(null);
        String body = item.path("body").isMissingNode() || item.path("body").isNull()
                ? null
                : item.path("body").asString(null);
        String htmlUrl = blankToOptional(item.path("html_url").asString(null)).orElse(null);
        OffsetDateTime publishedAt = parsePublishedAt(item.path("published_at").asString(null)).orElse(null);
        return Optional.of(new RemoteRelease(tagName, version, name, body, htmlUrl, effectivePrerelease, publishedAt));
    }

    private static boolean isRateLimitResponse(HttpHeaders headers) {
        if (headers == null) {
            return false;
        }
        Optional<String> remaining = headers.firstValue("x-ratelimit-remaining")
                .map(String::strip)
                .filter(s -> !s.isEmpty());
        if (remaining.isPresent() && "0".equals(remaining.get())) {
            return true;
        }
        boolean hasRetryAfter = headers.firstValue("retry-after")
                .map(String::strip)
                .filter(s -> !s.isEmpty())
                .isPresent();
        if (hasRetryAfter) {
            return true;
        }
        if (remaining.isPresent()) {
            return false;
        }
        return headers.firstValue("x-ratelimit-reset")
                .map(String::strip)
                .filter(s -> !s.isEmpty())
                .isPresent();
    }

    private Optional<OffsetDateTime> parseRateLimitReset(HttpHeaders headers) {
        Optional<String> retryAfter = headers.firstValue("retry-after");
        if (retryAfter.isPresent()) {
            String value = retryAfter.get().strip();
            try {
                long seconds = Long.parseLong(value);
                if (seconds >= 0) {
                    return Optional.of(OffsetDateTime.ofInstant(clock.instant().plusSeconds(seconds), ZoneOffset.UTC));
                }
            } catch (NumberFormatException ignored) {
                try {
                    Instant instant = DateTimeFormatter.RFC_1123_DATE_TIME.parse(value, Instant::from);
                    return Optional.of(OffsetDateTime.ofInstant(instant, ZoneOffset.UTC));
                } catch (DateTimeException | ArithmeticException ignoredDate) {
                    // Fall through to X-RateLimit-Reset
                }
            } catch (DateTimeException | ArithmeticException ignoredRange) {
                // Fall through to X-RateLimit-Reset
            }
        }
        Optional<String> rateReset = headers.firstValue("x-ratelimit-reset");
        if (rateReset.isPresent()) {
            try {
                long epochSeconds = Long.parseLong(rateReset.get().strip());
                if (epochSeconds > 0) {
                    return Optional.of(OffsetDateTime.ofInstant(Instant.ofEpochSecond(epochSeconds), ZoneOffset.UTC));
                }
            } catch (NumberFormatException | DateTimeException | ArithmeticException ignored) {
                // Ignore malformed or out-of-range header
            }
        }
        return Optional.empty();
    }

    private static Optional<OffsetDateTime> parsePublishedAt(String raw) {
        if (raw == null || raw.isBlank()) {
            return Optional.empty();
        }
        try {
            return Optional.of(OffsetDateTime.parse(raw.strip()));
        } catch (DateTimeParseException ex) {
            return Optional.empty();
        }
    }

    private static Optional<String> blankToOptional(String raw) {
        if (raw == null) {
            return Optional.empty();
        }
        String trimmed = raw.strip();
        return trimmed.isEmpty() ? Optional.empty() : Optional.of(trimmed);
    }

    private static String sanitizeMessage(String raw, String token, String fallback) {
        if (raw == null || raw.isBlank()) {
            return fallback;
        }
        String sanitized = raw;
        if (token != null && !token.isBlank()) {
            sanitized = sanitized.replace(token, "[REDACTED]");
            String stripped = token.strip();
            if (!stripped.isEmpty()) {
                sanitized = sanitized.replace(stripped, "[REDACTED]");
            }
            String escaped = token.replace("\r", "\\r").replace("\n", "\\n");
            if (!escaped.isEmpty()) {
                sanitized = sanitized.replace(escaped, "[REDACTED]");
            }
            String strippedEscaped = stripped.replace("\r", "\\r").replace("\n", "\\n");
            if (!strippedEscaped.isEmpty()) {
                sanitized = sanitized.replace(strippedEscaped, "[REDACTED]");
            }
        }
        sanitized = sanitized.replace('\r', ' ').replace('\n', ' ').strip();
        if (sanitized.isEmpty()) {
            return fallback;
        }
        return sanitized.length() > 300 ? sanitized.substring(0, 300) : sanitized;
    }
}
