package com.elexvx.humite.updates;

import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLDecoder;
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
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;
import javax.xml.XMLConstants;
import javax.xml.parsers.DocumentBuilderFactory;
import javax.xml.parsers.ParserConfigurationException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.w3c.dom.Document;
import org.w3c.dom.Element;
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;
import org.xml.sax.SAXException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * Resilient release metadata client supporting keyless static manifests, public GitHub Atom feeds,
 * and compatibility GitHub Releases REST API checks with ETag caching and safe bounds.
 */
@Component
public class GitHubReleaseClient {
    static final int MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final int RELEASES_PAGE_SIZE = 30;
    private static final int MAX_RELEASES_PAGES = 5;
    private static final int MAX_ETAG_LENGTH = 255;
    private static final int MAX_TAG_LENGTH = 100;
    private static final String DEFAULT_GITHUB_API_BASE = "https://api.github.com";
    private static final String GITHUB_WEB_BASE = "https://github.com";
    private static final String RAW_GITHUB_BASE = "https://raw.githubusercontent.com";
    private static final String GITHUB_API_VERSION = "2022-11-28";
    private static final String MANIFEST_ETAG_PREFIX = "m:";
    private static final String ATOM_ETAG_PREFIX = "a:";
    private static final String API_ETAG_PREFIX = "r:";
    private static final Pattern LINK_TARGET_PATTERN = Pattern.compile("^\\s*<([^>]+)>\\s*(.*)$");
    private static final Pattern TAG_IN_URL_PATTERN = Pattern.compile("/releases/tag/([^/?#]+)");

    private final HumiteProperties properties;
    private final ObjectMapper json;
    private final HttpClient http;
    private final Clock clock;
    private final boolean preferKeylessPublicSources;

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
                Clock.systemUTC(),
                true
        );
    }

    GitHubReleaseClient(HumiteProperties properties, ObjectMapper json, HttpClient http, Clock clock) {
        this(properties, json, http, clock, true);
    }

    GitHubReleaseClient(
            HumiteProperties properties,
            ObjectMapper json,
            HttpClient http,
            Clock clock,
            boolean preferKeylessPublicSources) {
        this.properties = properties;
        this.json = json;
        this.http = http;
        this.clock = clock == null ? Clock.systemUTC() : clock;
        this.preferKeylessPublicSources = preferKeylessPublicSources;
    }

    public FetchOutcome fetchLatest(UpdateChannel channel, String previousEtag) {
        UpdateChannel targetChannel = channel == null ? UpdateChannel.STABLE : channel;
        HumiteProperties.Updates cfg = properties.updates();
        String validPreviousEtag = validatePreviousEtag(previousEtag).orElse(null);

        Optional<URI> apiTargetOpt = buildReleasesUri(cfg);
        if (apiTargetOpt.isEmpty()) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, validPreviousEtag,
                    "GITHUB_CONFIG_INVALID", "GitHub Releases API base URL or repository is invalid");
        }
        URI apiTarget = apiTargetOpt.get();

        Optional<FetchOutcome> tokenError = validateTokenHeader(apiTarget, cfg.githubToken(), validPreviousEtag);
        if (tokenError.isPresent()) {
            return tokenError.get();
        }

        boolean hasManifestOverride = !cfg.manifestUrl().isBlank();
        boolean isDefaultGitHub = DEFAULT_GITHUB_API_BASE.equalsIgnoreCase(cfg.githubApiBaseUrl());
        boolean hasToken = !cfg.githubToken().isBlank();

        if (hasManifestOverride || (preferKeylessPublicSources && isDefaultGitHub && !hasToken)) {
            return fetchViaKeylessChain(cfg, apiTarget, targetChannel, validPreviousEtag, hasManifestOverride, isDefaultGitHub);
        }

        return fetchFromRestApi(cfg, apiTarget, targetChannel, stripKnownEtagPrefix(validPreviousEtag), false);
    }

    private FetchOutcome fetchViaKeylessChain(
            HumiteProperties.Updates cfg,
            URI apiTarget,
            UpdateChannel targetChannel,
            String validPreviousEtag,
            boolean hasManifestOverride,
            boolean isDefaultGitHub) {
        FetchOutcome primaryFailure = null;

        Optional<URI> manifestUri = hasManifestOverride
                ? parseHttpUri(cfg.manifestUrl())
                : buildDefaultManifestUri(cfg);
        if (hasManifestOverride && manifestUri.isEmpty()) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, validPreviousEtag,
                    "GITHUB_CONFIG_INVALID", "Configured release manifest URL is invalid");
        }
        if (manifestUri.isPresent()) {
            FetchOutcome manifestOutcome = fetchFromStaticManifest(
                    manifestUri.get(), cfg, targetChannel, extractTaggedEtag(validPreviousEtag, MANIFEST_ETAG_PREFIX),
                    validPreviousEtag);
            if (isSuccessOutcome(manifestOutcome)) {
                return manifestOutcome;
            }
            if (!"GITHUB_HTTP_404".equals(manifestOutcome.errorCode())) {
                primaryFailure = manifestOutcome;
            }
        }

        if (isDefaultGitHub) {
            Optional<URI> atomUri = buildAtomFeedUri(cfg);
            if (atomUri.isPresent()) {
                FetchOutcome atomOutcome = fetchFromAtomFeed(
                        atomUri.get(), cfg, targetChannel, extractTaggedEtag(validPreviousEtag, ATOM_ETAG_PREFIX),
                        validPreviousEtag);
                if (isSuccessOutcome(atomOutcome)) {
                    return atomOutcome;
                }
                if (primaryFailure == null) {
                    primaryFailure = atomOutcome;
                }
            }
        }

        String apiPreviousEtag = extractTaggedEtag(validPreviousEtag, API_ETAG_PREFIX);
        FetchOutcome apiOutcome = fetchFromRestApi(cfg, apiTarget, targetChannel, apiPreviousEtag, true);
        if (isSuccessOutcome(apiOutcome)) {
            return apiOutcome;
        }
        if (primaryFailure != null && apiOutcome.status() == FetchStatus.RATE_LIMITED) {
            return primaryFailure;
        }
        return primaryFailure != null && isPreferredFailure(primaryFailure, apiOutcome)
                ? primaryFailure
                : apiOutcome;
    }

    private static boolean isPreferredFailure(FetchOutcome primaryFailure, FetchOutcome fallbackOutcome) {
        if (primaryFailure.status() == FetchStatus.TIMEOUT || primaryFailure.status() == FetchStatus.INVALID_RESPONSE) {
            return true;
        }
        return fallbackOutcome.status() == FetchStatus.UNAVAILABLE && primaryFailure.status() != FetchStatus.UNAVAILABLE;
    }

    private FetchOutcome fetchFromStaticManifest(
            URI manifestUri,
            HumiteProperties.Updates cfg,
            UpdateChannel targetChannel,
            String sourceEtag,
            String fallbackEtag) {
        try {
            RawHttpResult result = executeHttpGet(
                    manifestUri,
                    cfg.requestTimeout(),
                    "application/json",
                    sourceEtag,
                    null,
                    fallbackEtag,
                    cfg.githubToken(),
                    MANIFEST_ETAG_PREFIX);
            if (result.terminalOutcome() != null) {
                return result.terminalOutcome();
            }
            JsonNode root = json.readTree(new String(result.bodyBytes(), StandardCharsets.UTF_8));
            Optional<Optional<RemoteRelease>> parsed = parseManifestNode(root, targetChannel);
            if (parsed.isEmpty()) {
                return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_INVALID_PAYLOAD", "Expected manifest object or release array");
            }
            return new FetchOutcome(FetchStatus.OK, result.taggedEtag(), parsed.get().orElse(null), null, null, null);
        } catch (HttpTimeoutException ex) {
            return FetchOutcome.error(FetchStatus.TIMEOUT, fallbackEtag,
                    "GITHUB_TIMEOUT", "Request to update manifest timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag,
                    "GITHUB_INTERRUPTED", "Update check was interrupted");
        } catch (JacksonException ex) {
            return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, fallbackEtag,
                    "GITHUB_INVALID_JSON", "Failed to parse update manifest JSON");
        } catch (IOException ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNREACHABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Failed to reach update manifest"));
        } catch (Exception ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNAVAILABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Update manifest check failed"));
        }
    }

    private FetchOutcome fetchFromAtomFeed(
            URI atomUri,
            HumiteProperties.Updates cfg,
            UpdateChannel targetChannel,
            String sourceEtag,
            String fallbackEtag) {
        try {
            RawHttpResult result = executeHttpGet(
                    atomUri,
                    cfg.requestTimeout(),
                    "application/atom+xml, application/xml;q=0.9",
                    sourceEtag,
                    null,
                    fallbackEtag,
                    cfg.githubToken(),
                    ATOM_ETAG_PREFIX);
            if (result.terminalOutcome() != null) {
                return result.terminalOutcome();
            }
            Optional<RemoteRelease> best = parseAtomFeed(result.bodyBytes(), targetChannel);
            return new FetchOutcome(FetchStatus.OK, result.taggedEtag(), best.orElse(null), null, null, null);
        } catch (HttpTimeoutException ex) {
            return FetchOutcome.error(FetchStatus.TIMEOUT, fallbackEtag,
                    "GITHUB_TIMEOUT", "Request to release feed timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag,
                    "GITHUB_INTERRUPTED", "Release feed check was interrupted");
        } catch (SAXException | ParserConfigurationException ex) {
            return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, fallbackEtag,
                    "GITHUB_INVALID_PAYLOAD", "Failed to parse release Atom feed");
        } catch (IOException ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNREACHABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Failed to reach release feed"));
        } catch (Exception ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNAVAILABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Release feed check failed"));
        }
    }

    private FetchOutcome fetchFromRestApi(
            HumiteProperties.Updates cfg,
            URI targetUri,
            UpdateChannel targetChannel,
            String apiEtag,
            boolean prefixResultEtag) {
        String etagPrefix = prefixResultEtag ? API_ETAG_PREFIX : "";
        String fallbackEtag = apiEtag == null ? null : etagPrefix + apiEtag;
        try {
            PageResult page1 = fetchApiPage(targetUri, cfg, apiEtag, fallbackEtag, etagPrefix);
            if (page1.terminalOutcome() != null) {
                return page1.terminalOutcome();
            }
            if (page1.root() == null || !page1.root().isArray()) {
                return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_INVALID_PAYLOAD", "Expected JSON array from GitHub Releases API");
            }

            String page1Etag = tagReturnedEtag(etagPrefix, page1.etag()).orElse(null);
            Optional<RemoteRelease> best = selectLatestRelease(page1.root(), targetChannel);
            int firstPageCount = page1.root().size();

            if (best.isEmpty()) {
                PageScanResult scanResult = fetchAdditionalPages(
                        page1, targetUri, cfg, targetChannel, fallbackEtag, etagPrefix);
                if (scanResult.terminalOutcome() != null) {
                    return scanResult.terminalOutcome();
                }
                best = Optional.ofNullable(scanResult.bestRelease());
            }

            if (best.isEmpty() && targetChannel == UpdateChannel.STABLE && firstPageCount >= RELEASES_PAGE_SIZE) {
                PageScanResult fallbackResult = fetchLatestStableFallback(cfg, fallbackEtag, etagPrefix);
                if (fallbackResult.terminalOutcome() != null) {
                    return fallbackResult.terminalOutcome();
                }
                best = Optional.ofNullable(fallbackResult.bestRelease());
            }

            return new FetchOutcome(FetchStatus.OK, page1Etag, best.orElse(null), null, null, null);
        } catch (HttpTimeoutException ex) {
            return FetchOutcome.error(FetchStatus.TIMEOUT, fallbackEtag,
                    "GITHUB_TIMEOUT", "Request to GitHub Releases API timed out");
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag,
                    "GITHUB_INTERRUPTED", "GitHub release check was interrupted");
        } catch (JacksonException ex) {
            return FetchOutcome.error(FetchStatus.INVALID_RESPONSE, fallbackEtag,
                    "GITHUB_INVALID_JSON", "Failed to parse GitHub Releases JSON payload");
        } catch (IOException ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNREACHABLE",
                    sanitizeMessage(ex.getMessage(), cfg.githubToken(), "Failed to reach GitHub Releases API"));
        } catch (Exception ex) {
            return FetchOutcome.error(FetchStatus.UNAVAILABLE, fallbackEtag, "GITHUB_UNAVAILABLE",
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
            String fallbackEtag,
            String etagPrefix) throws IOException, InterruptedException {
        Optional<RemoteRelease> best = Optional.empty();
        int pagesFetched = 1;
        HttpHeaders currentHeaders = page1.headers();
        URI currentUri = targetUri;

        while (best.isEmpty() && pagesFetched < MAX_RELEASES_PAGES) {
            Optional<URI> nextUri = parseNextLinkUri(currentHeaders, currentUri);
            if (nextUri.isEmpty()) {
                break;
            }
            PageResult nextPage = fetchApiPage(nextUri.get(), cfg, null, fallbackEtag, etagPrefix);
            if (nextPage.terminalOutcome() != null) {
                return PageScanResult.terminal(nextPage.terminalOutcome());
            }
            if (nextPage.root() == null || !nextPage.root().isArray()) {
                return PageScanResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE,
                        fallbackEtag,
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
            String fallbackEtag,
            String etagPrefix) throws IOException, InterruptedException {
        Optional<URI> latestUri = buildLatestReleaseUri(cfg);
        if (latestUri.isEmpty()) {
            return PageScanResult.found(null);
        }
        PageResult latestPage = fetchApiPage(latestUri.get(), cfg, null, fallbackEtag, etagPrefix);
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

    private PageResult fetchApiPage(
            URI uri,
            HumiteProperties.Updates cfg,
            String ifNoneMatchEtag,
            String fallbackEtag,
            String etagPrefix) throws IOException, InterruptedException {
        String token = cfg.githubToken();
        RawHttpResult result = executeHttpGet(
                uri,
                cfg.requestTimeout(),
                "application/vnd.github+json",
                ifNoneMatchEtag,
                token != null && !token.isBlank() ? token : null,
                fallbackEtag,
                token,
                etagPrefix);
        if (result.terminalOutcome() != null) {
            return PageResult.terminal(result.terminalOutcome());
        }
        JsonNode root = json.readTree(new String(result.bodyBytes(), StandardCharsets.UTF_8));
        return PageResult.page(root, result.rawEtag(), result.headers());
    }

    private RawHttpResult executeHttpGet(
            URI uri,
            java.time.Duration timeout,
            String acceptHeader,
            String ifNoneMatchEtag,
            String authBearerToken,
            String fallbackEtag,
            String secretForSanitize,
            String etagPrefix) throws IOException, InterruptedException {
        HttpRequest.Builder requestBuilder = HttpRequest.newBuilder(uri)
                .timeout(timeout)
                .header("Accept", acceptHeader)
                .header("User-Agent", "Humite-Update-Checker/1.0")
                .header("Accept-Encoding", "gzip, deflate")
                .GET();
        if ("application/vnd.github+json".equals(acceptHeader)) {
            requestBuilder.header("X-GitHub-Api-Version", GITHUB_API_VERSION);
        }
        if (ifNoneMatchEtag != null && !ifNoneMatchEtag.isBlank()) {
            requestBuilder.header("If-None-Match", ifNoneMatchEtag);
        }
        if (authBearerToken != null && !authBearerToken.isBlank()) {
            requestBuilder.header("Authorization", "Bearer " + authBearerToken);
        }

        HttpResponse<InputStream> response = http.send(requestBuilder.build(), HttpResponse.BodyHandlers.ofInputStream());
        try (InputStream bodyStream = response.body()) {
            int status = response.statusCode();
            if (status == 304) {
                String rawEtag = boundEtag(response.headers().firstValue("etag").orElse(ifNoneMatchEtag)).orElse(null);
                String tagged = tagReturnedEtag(etagPrefix, rawEtag).orElse(fallbackEtag);
                return RawHttpResult.terminal(
                        new FetchOutcome(FetchStatus.NOT_MODIFIED, tagged, null, null, null, null));
            }
            if (status == 429 || (status == 403 && isRateLimitResponse(response.headers()))) {
                OffsetDateTime resetAt = parseRateLimitReset(response.headers()).orElse(null);
                return RawHttpResult.terminal(FetchOutcome.error(
                        FetchStatus.RATE_LIMITED, fallbackEtag,
                        "GITHUB_RATE_LIMITED", "Update endpoint returned HTTP " + status, resetAt));
            }
            if (status != 200) {
                return RawHttpResult.terminal(FetchOutcome.error(
                        FetchStatus.UNAVAILABLE, fallbackEtag,
                        "GITHUB_HTTP_" + status, "Update endpoint returned HTTP " + status));
            }

            Optional<String> contentLength = response.headers().firstValue("content-length");
            if (contentLength.isPresent()) {
                try {
                    long declared = Long.parseLong(contentLength.get().strip());
                    if (declared > MAX_RESPONSE_BYTES) {
                        return RawHttpResult.terminal(FetchOutcome.error(
                                FetchStatus.INVALID_RESPONSE, fallbackEtag,
                                "GITHUB_RESPONSE_TOO_LARGE", "Update response exceeded size limit"));
                    }
                } catch (NumberFormatException ignored) {
                    // Ignore malformed Content-Length header and enforce bounded stream read below.
                }
            }

            Optional<byte[]> rawBytes = readBounded(bodyStream);
            if (rawBytes.isEmpty()) {
                return RawHttpResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_RESPONSE_TOO_LARGE", "Update response exceeded size limit"));
            }

            Optional<byte[]> decodedBytes;
            try {
                decodedBytes = decodePayload(rawBytes.get(), response.headers());
            } catch (IOException ex) {
                return RawHttpResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE,
                        fallbackEtag,
                        "GITHUB_INVALID_PAYLOAD",
                        sanitizeMessage(ex.getMessage(), secretForSanitize,
                                "Failed to decode release payload")));
            }
            if (decodedBytes.isEmpty()) {
                return RawHttpResult.terminal(FetchOutcome.error(
                        FetchStatus.INVALID_RESPONSE, fallbackEtag,
                        "GITHUB_RESPONSE_TOO_LARGE", "Decoded update response exceeded size limit"));
            }

            String rawEtag = boundEtag(response.headers().firstValue("etag").orElse(null)).orElse(null);
            String tagged = tagReturnedEtag(etagPrefix, rawEtag).orElse(null);
            return RawHttpResult.ok(decodedBytes.get(), rawEtag, tagged, response.headers());
        }
    }

    private Optional<Optional<RemoteRelease>> parseManifestNode(JsonNode root, UpdateChannel channel) {
        if (root == null) {
            return Optional.empty();
        }
        if (root.isArray()) {
            return Optional.of(selectLatestRelease(root, channel));
        }
        if (!root.isObject()) {
            return Optional.empty();
        }
        boolean hasReleases = root.has("releases");
        boolean hasStable = root.has("stable");
        boolean hasPrerelease = root.has("prerelease");
        if (!hasReleases && !hasStable && !hasPrerelease) {
            return Optional.empty();
        }
        Optional<RemoteRelease> best = Optional.empty();
        if (hasReleases) {
            JsonNode releasesNode = root.get("releases");
            if (releasesNode != null && !releasesNode.isNull()) {
                if (!releasesNode.isArray()) {
                    return Optional.empty();
                }
                best = pickHigher(best, selectLatestRelease(releasesNode, channel));
            }
        }
        if (hasStable) {
            best = pickHigher(best, parseReleaseObject(root.get("stable"), channel));
        }
        if (channel == UpdateChannel.PRERELEASE && hasPrerelease) {
            best = pickHigher(best, parseReleaseObject(root.get("prerelease"), channel));
        }
        return Optional.of(best);
    }

    private static Optional<RemoteRelease> parseAtomFeed(byte[] xmlBytes, UpdateChannel channel)
            throws ParserConfigurationException, SAXException, IOException {
        DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
        factory.setFeature(XMLConstants.FEATURE_SECURE_PROCESSING, true);
        factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
        factory.setFeature("http://xml.org/sax/features/external-general-entities", false);
        factory.setFeature("http://xml.org/sax/features/external-parameter-entities", false);
        factory.setFeature("http://apache.org/xml/features/nonvalidating/load-external-dtd", false);
        factory.setXIncludeAware(false);
        factory.setExpandEntityReferences(false);
        factory.setNamespaceAware(true);

        Document doc = factory.newDocumentBuilder().parse(new ByteArrayInputStream(xmlBytes));
        Element root = doc.getDocumentElement();
        if (root == null) {
            throw new SAXException("Missing XML root element");
        }
        String rootName = root.getLocalName() != null ? root.getLocalName() : root.getTagName();
        if (!"feed".equals(rootName)) {
            throw new SAXException("Expected Atom <feed> root element");
        }

        Optional<RemoteRelease> best = Optional.empty();
        NodeList children = root.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node node = children.item(i);
            if (!(node instanceof Element entry)) {
                continue;
            }
            String name = entry.getLocalName() != null ? entry.getLocalName() : entry.getTagName();
            if (!"entry".equals(name)) {
                continue;
            }
            best = pickHigher(best, parseAtomEntry(entry, channel));
        }
        return best;
    }

    private static Optional<RemoteRelease> parseAtomEntry(Element entry, UpdateChannel channel) {
        String href = extractAtomLinkHref(entry).orElse(null);
        String idText = childElementText(entry, "id").orElse(null);
        String tagName = extractTagFromUrlOrId(href, idText).orElse(null);
        if (tagName == null || tagName.isEmpty() || tagName.length() > MAX_TAG_LENGTH) {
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
        boolean prerelease = version.isPrerelease();
        if (channel == UpdateChannel.STABLE && prerelease) {
            return Optional.empty();
        }

        String title = childElementText(entry, "title").flatMap(GitHubReleaseClient::blankToOptional).orElse(null);
        String body = childElementText(entry, "content")
                .map(GitHubReleaseClient::atomHtmlToMarkdown)
                .flatMap(GitHubReleaseClient::blankToOptional)
                .orElse(null);
        OffsetDateTime publishedAt = childElementText(entry, "updated")
                .flatMap(GitHubReleaseClient::parsePublishedAt)
                .orElse(null);
        return Optional.of(new RemoteRelease(tagName, version, title, body, href, prerelease, publishedAt));
    }

    private static Optional<String> extractAtomLinkHref(Element entry) {
        NodeList children = entry.getChildNodes();
        String fallback = null;
        for (int i = 0; i < children.getLength(); i++) {
            Node node = children.item(i);
            if (!(node instanceof Element el)) {
                continue;
            }
            String localName = el.getLocalName() != null ? el.getLocalName() : el.getTagName();
            if (!"link".equals(localName)) {
                continue;
            }
            String href = blankToOptional(el.getAttribute("href")).orElse(null);
            if (href == null || (!href.startsWith("https://") && !href.startsWith("http://"))) {
                continue;
            }
            String rel = el.getAttribute("rel");
            if (rel == null || rel.isBlank() || "alternate".equalsIgnoreCase(rel.strip())) {
                return Optional.of(href);
            }
            if (fallback == null) {
                fallback = href;
            }
        }
        return Optional.ofNullable(fallback);
    }

    private static Optional<String> childElementText(Element parent, String targetName) {
        NodeList children = parent.getChildNodes();
        for (int i = 0; i < children.getLength(); i++) {
            Node node = children.item(i);
            if (!(node instanceof Element el)) {
                continue;
            }
            String localName = el.getLocalName() != null ? el.getLocalName() : el.getTagName();
            if (targetName.equals(localName)) {
                return Optional.ofNullable(el.getTextContent());
            }
        }
        return Optional.empty();
    }

    private static Optional<String> extractTagFromUrlOrId(String href, String idText) {
        if (href != null) {
            Matcher matcher = TAG_IN_URL_PATTERN.matcher(href);
            if (matcher.find()) {
                try {
                    return blankToOptional(URLDecoder.decode(matcher.group(1), StandardCharsets.UTF_8));
                } catch (IllegalArgumentException ignored) {
                    return blankToOptional(matcher.group(1));
                }
            }
        }
        if (idText != null) {
            int lastSlash = idText.lastIndexOf('/');
            if (lastSlash >= 0 && lastSlash + 1 < idText.length()) {
                return blankToOptional(idText.substring(lastSlash + 1));
            }
        }
        return Optional.empty();
    }

    private static String atomHtmlToMarkdown(String rawHtml) {
        if (rawHtml == null || rawHtml.isBlank()) {
            return "";
        }
        String text = rawHtml
                .replaceAll("(?i)<h[1-6][^>]*>", "\n## ")
                .replaceAll("(?i)</h[1-6]>", "\n\n")
                .replaceAll("(?i)<li[^>]*>", "\n- ")
                .replaceAll("(?i)</li>", "")
                .replaceAll("(?i)<br\\s*/?>", "\n")
                .replaceAll("(?i)</p>", "\n\n")
                .replaceAll("(?i)</(?:ul|ol|pre|blockquote|div)>", "\n\n")
                .replaceAll("(?is)<code[^>]*>(.*?)</code>", "`$1`")
                .replaceAll("<[^>]+>", "")
                .replace("&nbsp;", " ")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&amp;", "&");
        return text.replaceAll("\\n{3,}", "\n\n").strip();
    }

    private static boolean isSuccessOutcome(FetchOutcome outcome) {
        return outcome != null
                && (outcome.status() == FetchStatus.OK || outcome.status() == FetchStatus.NOT_MODIFIED);
    }

    private record RawHttpResult(
            FetchOutcome terminalOutcome,
            byte[] bodyBytes,
            String rawEtag,
            String taggedEtag,
            HttpHeaders headers) {

        private static RawHttpResult terminal(FetchOutcome outcome) {
            return new RawHttpResult(outcome, null, null, null, null);
        }

        private static RawHttpResult ok(byte[] bodyBytes, String rawEtag, String taggedEtag, HttpHeaders headers) {
            return new RawHttpResult(null, bodyBytes, rawEtag, taggedEtag, headers);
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

    private static String extractTaggedEtag(String storedEtag, String prefix) {
        if (storedEtag == null || storedEtag.isBlank()) {
            return null;
        }
        return storedEtag.startsWith(prefix) ? storedEtag.substring(prefix.length()) : null;
    }

    private static String stripKnownEtagPrefix(String storedEtag) {
        if (storedEtag == null || storedEtag.isBlank()) {
            return null;
        }
        for (String prefix : List.of(MANIFEST_ETAG_PREFIX, ATOM_ETAG_PREFIX, API_ETAG_PREFIX)) {
            if (storedEtag.startsWith(prefix)) {
                return prefix.equals(API_ETAG_PREFIX) ? storedEtag.substring(prefix.length()) : null;
            }
        }
        return storedEtag;
    }

    private static Optional<String> tagReturnedEtag(String prefix, String rawEtag) {
        if (rawEtag == null || rawEtag.isBlank()) {
            return Optional.empty();
        }
        String candidate = prefix + rawEtag;
        return candidate.length() > MAX_ETAG_LENGTH ? Optional.empty() : Optional.of(candidate);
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

    private static Optional<URI> parseHttpUri(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return Optional.empty();
        }
        try {
            URI uri = URI.create(rawUrl.strip());
            String scheme = uri.getScheme();
            if ((!"https".equalsIgnoreCase(scheme) && !"http".equalsIgnoreCase(scheme))
                    || uri.getHost() == null || uri.getHost().isBlank()) {
                return Optional.empty();
            }
            return Optional.of(uri);
        } catch (IllegalArgumentException ex) {
            return Optional.empty();
        }
    }

    private static Optional<URI> buildDefaultManifestUri(HumiteProperties.Updates cfg) {
        if (cfg == null || cfg.githubOwner().isBlank() || cfg.githubRepo().isBlank()) {
            return Optional.empty();
        }
        String owner = URLEncoder.encode(cfg.githubOwner(), StandardCharsets.UTF_8);
        String repo = URLEncoder.encode(cfg.githubRepo(), StandardCharsets.UTF_8);
        return parseHttpUri(RAW_GITHUB_BASE + "/" + owner + "/" + repo + "/updates/updates.json");
    }

    private static Optional<URI> buildAtomFeedUri(HumiteProperties.Updates cfg) {
        if (cfg == null || cfg.githubOwner().isBlank() || cfg.githubRepo().isBlank()) {
            return Optional.empty();
        }
        String owner = URLEncoder.encode(cfg.githubOwner(), StandardCharsets.UTF_8);
        String repo = URLEncoder.encode(cfg.githubRepo(), StandardCharsets.UTF_8);
        return parseHttpUri(GITHUB_WEB_BASE + "/" + owner + "/" + repo + "/releases.atom");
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
            Optional<URI> baseOpt = parseHttpUri(cfg.githubApiBaseUrl());
            if (baseOpt.isEmpty()) {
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
        String tagName = textField(item, "tag_name", "tagName").orElse("");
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

        String name = textField(item, "name", "title").orElse(null);
        String body = rawTextField(item, "body");
        String htmlUrl = textField(item, "html_url", "htmlUrl").orElse(null);
        OffsetDateTime publishedAt = textField(item, "published_at", "publishedAt")
                .flatMap(GitHubReleaseClient::parsePublishedAt)
                .orElse(null);
        return Optional.of(new RemoteRelease(tagName, version, name, body, htmlUrl, effectivePrerelease, publishedAt));
    }

    private static Optional<String> textField(JsonNode node, String primary, String fallback) {
        JsonNode field = node.path(primary);
        if (field.isMissingNode() || field.isNull()) {
            field = node.path(fallback);
        }
        return blankToOptional(field.asString(null));
    }

    private static String rawTextField(JsonNode node, String name) {
        JsonNode field = node.path(name);
        return field.isMissingNode() || field.isNull() ? null : field.asString(null);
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
