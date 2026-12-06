package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchOutcome;
import com.elexvx.humite.updates.GitHubReleaseClient.FetchStatus;
import com.elexvx.humite.updates.SystemUpdateModels.UpdateChannel;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.DeflaterOutputStream;
import java.util.zip.GZIPOutputStream;
import javax.net.ssl.SSLSession;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentMatchers;
import tools.jackson.databind.ObjectMapper;

class GitHubReleaseClientTest {
    private static final Clock FIXED_CLOCK = Clock.fixed(Instant.parse("2026-11-23T12:00:00Z"), ZoneOffset.UTC);
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void filtersStableAndPrereleaseChannelsAndIgnoresDraftsAndMalformedTags() throws Exception {
        String payload = """
                [
                  {"tag_name": "v1.3.0", "name": "Draft", "draft": true, "prerelease": false, "body": "draft notes"},
                  {"tag_name": "nightly-2026", "name": "Nightly", "draft": false, "prerelease": false},
                  {"tag_name": "v1.2.0-rc.1", "name": "1.2.0 RC1", "draft": false, "prerelease": true,
                   "body": "rc notes", "html_url": "https://example/rc1", "published_at": "2026-11-22T10:00:00Z"},
                  {"tag_name": "v1.2.0-beta.2", "name": "1.2.0 Beta 2", "draft": false, "prerelease": false,
                   "body": "semver prerelease even if flag false"},
                  {"tag_name": "v1.0.5", "name": "1.0.5", "draft": false, "prerelease": false},
                  {"tag_name": "v1.1.0", "name": "1.1.0", "draft": false, "prerelease": false,
                   "body": "stable notes", "html_url": "https://example/1.1.0", "published_at": "2026-11-21T10:00:00Z"}
                ]
                """;
        var http = mock(HttpClient.class);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, payload, Map.of("ETag", List.of("\"etag-1\""))));

        var client = new GitHubReleaseClient(properties("https://api.github.com", ""), json, http, FIXED_CLOCK, false);

        FetchOutcome stable = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(stable.status()).isEqualTo(FetchStatus.OK);
        assertThat(stable.etag()).isEqualTo("\"etag-1\"");
        assertThat(stable.latestRelease()).isNotNull();
        assertThat(stable.latestRelease().tagName()).isEqualTo("v1.1.0");
        assertThat(stable.latestRelease().version()).isEqualByComparingTo(SemVer.parse("1.1.0"));
        assertThat(stable.latestRelease().prerelease()).isFalse();

        FetchOutcome pre = client.fetchLatest(UpdateChannel.PRERELEASE, null);
        assertThat(pre.status()).isEqualTo(FetchStatus.OK);
        assertThat(pre.latestRelease()).isNotNull();
        assertThat(pre.latestRelease().tagName()).isEqualTo("v1.2.0-rc.1");
        assertThat(pre.latestRelease().prerelease()).isTrue();
    }

    @Test
    void sendsAuthAndEtagHeadersAndHandlesNotModifiedAndGzip() throws Exception {
        var capturedRequest = new AtomicReference<HttpRequest>();
        var http = mock(HttpClient.class);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    capturedRequest.set(req);
                    return textResponse(req, 304, "", Map.of("ETag", List.of("\"cached-etag\"")));
                });

        var client = new GitHubReleaseClient(
                properties("http://127.0.0.1:9999", "secret-token-xyz"), json, http, FIXED_CLOCK);

        FetchOutcome notMod = client.fetchLatest(UpdateChannel.STABLE, "\"cached-etag\"");
        assertThat(notMod.status()).isEqualTo(FetchStatus.NOT_MODIFIED);
        assertThat(notMod.etag()).isEqualTo("\"cached-etag\"");
        HttpRequest sent = capturedRequest.get();
        assertThat(sent.uri().toString()).isEqualTo("http://127.0.0.1:9999/repos/johntao2004/Humite/releases?per_page=30");
        assertThat(sent.headers().firstValue("Authorization")).contains("Bearer secret-token-xyz");
        assertThat(sent.headers().firstValue("If-None-Match")).contains("\"cached-etag\"");
        assertThat(sent.headers().firstValue("Accept")).contains("application/vnd.github+json");

        byte[] gzipped = gzip("[{\"tag_name\":\"v1.5.0\",\"draft\":false,\"prerelease\":false}]");
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> bytesResponse(
                        inv.getArgument(0), 200, gzipped, Map.of("Content-Encoding", List.of("gzip"))));

        FetchOutcome gzipOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(gzipOutcome.status()).isEqualTo(FetchStatus.OK);
        assertThat(gzipOutcome.latestRelease().tagName()).isEqualTo("v1.5.0");
    }

    @Test
    void handlesRateLimitsTimeoutsUnreachableBadJsonAndOversizedResponsesWithoutLeakingToken() throws Exception {
        var http = mock(HttpClient.class);
        var client = new GitHubReleaseClient(
                properties("https://api.github.com", "super-secret-token"), json, http, FIXED_CLOCK);

        long epochReset = 1795440000L;
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403, "{}",
                        Map.of("X-RateLimit-Reset", List.of(String.valueOf(epochReset)))));
        FetchOutcome rate403 = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate403.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate403.rateLimitResetAt()).isEqualTo(OffsetDateTime.ofInstant(Instant.ofEpochSecond(epochReset), ZoneOffset.UTC));

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 429, "{}", Map.of("Retry-After", List.of("120"))));
        FetchOutcome rate429 = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate429.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate429.rateLimitResetAt()).isEqualTo(OffsetDateTime.parse("2026-11-23T12:02:00Z"));

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenThrow(new HttpTimeoutException("timed out"));
        FetchOutcome timeout = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(timeout.status()).isEqualTo(FetchStatus.TIMEOUT);
        assertThat(timeout.errorCode()).isEqualTo("GITHUB_TIMEOUT");

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenThrow(new ConnectException("failed with super-secret-token"));
        FetchOutcome connectErr = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(connectErr.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(connectErr.errorDetail()).doesNotContain("super-secret-token");

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 502, "bad gateway", Map.of()));
        assertThat(client.fetchLatest(UpdateChannel.STABLE, null).status()).isEqualTo(FetchStatus.UNAVAILABLE);

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "{not-valid-json", Map.of()));
        assertThat(client.fetchLatest(UpdateChannel.STABLE, null).status()).isEqualTo(FetchStatus.INVALID_RESPONSE);

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "{\"message\":\"not an array\"}", Map.of()));
        assertThat(client.fetchLatest(UpdateChannel.STABLE, null).status()).isEqualTo(FetchStatus.INVALID_RESPONSE);

        byte[] oversized = new byte[GitHubReleaseClient.MAX_RESPONSE_BYTES + 1];
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> bytesResponse(inv.getArgument(0), 200, oversized, Map.of()));
        FetchOutcome tooLarge = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(tooLarge.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(tooLarge.errorCode()).isEqualTo("GITHUB_RESPONSE_TOO_LARGE");

        // HTTP 403 without rate-limit headers must be UNAVAILABLE (GITHUB_HTTP_403), not RATE_LIMITED.
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403, "{\"message\":\"Bad credentials\"}", Map.of()));
        FetchOutcome forbidden = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(forbidden.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(forbidden.errorCode()).isEqualTo("GITHUB_HTTP_403");

        // HTTP 403 with X-RateLimit-Remaining: 0 must be RATE_LIMITED even without reset header.
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403, "{}", Map.of("X-RateLimit-Remaining", List.of("0"))));
        FetchOutcome rate403RemainingZero = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate403RemainingZero.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate403RemainingZero.errorCode()).isEqualTo("GITHUB_RATE_LIMITED");

        // Corrupt gzip, corrupt deflate, and unsupported content-encoding must be INVALID_RESPONSE.
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "not-a-gzip", Map.of("Content-Encoding", List.of("gzip"))));
        FetchOutcome corruptGzip = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(corruptGzip.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(corruptGzip.errorCode()).isEqualTo("GITHUB_INVALID_PAYLOAD");

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "not-deflate", Map.of("Content-Encoding", List.of("deflate"))));
        FetchOutcome corruptDeflate = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(corruptDeflate.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(corruptDeflate.errorCode()).isEqualTo("GITHUB_INVALID_PAYLOAD");

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "[]", Map.of("Content-Encoding", List.of("br"))));
        FetchOutcome unsupportedEncoding = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(unsupportedEncoding.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(unsupportedEncoding.errorCode()).isEqualTo("GITHUB_INVALID_PAYLOAD");
    }

    @Test
    void distinguishes403WithPositiveRemainingFromRateLimitAndIgnoresOverflowResetHeaders() throws Exception {
        var http = mock(HttpClient.class);
        var client = new GitHubReleaseClient(
                properties("https://api.github.com", ""), json, http, FIXED_CLOCK);

        // 403 with positive X-RateLimit-Remaining and X-RateLimit-Reset (no Retry-After) -> UNAVAILABLE (GITHUB_HTTP_403)
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403,
                        "{\"message\":\"Resource not accessible by integration\"}",
                        Map.of(
                                "X-RateLimit-Limit", List.of("60"),
                                "X-RateLimit-Remaining", List.of("59"),
                                "X-RateLimit-Reset", List.of("1795440000"))));
        FetchOutcome forbiddenWithRemaining = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(forbiddenWithRemaining.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(forbiddenWithRemaining.errorCode()).isEqualTo("GITHUB_HTTP_403");
        assertThat(forbiddenWithRemaining.rateLimitResetAt()).isNull();

        // 403 with X-RateLimit-Reset alone (no X-RateLimit-Remaining) -> RATE_LIMITED
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403, "{}",
                        Map.of("X-RateLimit-Reset", List.of("1795440000"))));
        FetchOutcome rate403ResetOnly = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate403ResetOnly.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate403ResetOnly.errorCode()).isEqualTo("GITHUB_RATE_LIMITED");
        assertThat(rate403ResetOnly.rateLimitResetAt()).isEqualTo(OffsetDateTime.ofInstant(Instant.ofEpochSecond(1795440000L), ZoneOffset.UTC));

        // 429 with out-of-range Retry-After -> RATE_LIMITED (GITHUB_RATE_LIMITED) with null reset timestamp
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 429, "{}",
                        Map.of("Retry-After", List.of("999999999999999999"))));
        FetchOutcome rate429Overflow = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate429Overflow.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate429Overflow.errorCode()).isEqualTo("GITHUB_RATE_LIMITED");
        assertThat(rate429Overflow.rateLimitResetAt()).isNull();

        // 403 with X-RateLimit-Remaining: 0 and out-of-range X-RateLimit-Reset -> RATE_LIMITED with null reset timestamp
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 403, "{}",
                        Map.of(
                                "X-RateLimit-Remaining", List.of("0"),
                                "X-RateLimit-Reset", List.of("999999999999999999"))));
        FetchOutcome rate403Overflow = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(rate403Overflow.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(rate403Overflow.errorCode()).isEqualTo("GITHUB_RATE_LIMITED");
        assertThat(rate403Overflow.rateLimitResetAt()).isNull();
    }

    @Test
    void rejectsCrlfAndNonAsciiTokensWithoutCrashingOrLeakingToken() {
        var http = mock(HttpClient.class);

        var crlfClient = new GitHubReleaseClient(
                properties("https://api.github.com", "tok\r\nInjected: bad"), json, http, FIXED_CLOCK);
        FetchOutcome crlfOutcome = crlfClient.fetchLatest(UpdateChannel.STABLE, "\"valid-etag\"");
        assertThat(crlfOutcome.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(crlfOutcome.errorCode()).isEqualTo("GITHUB_CONFIG_INVALID");
        assertThat(crlfOutcome.etag()).isEqualTo("\"valid-etag\"");
        assertThat(crlfOutcome.errorDetail())
                .doesNotContain("tok")
                .doesNotContain("Bearer")
                .doesNotContain("Injected");

        var zwspClient = new GitHubReleaseClient(
                properties("https://api.github.com", "ghp_secret\u200Btoken"), json, http, FIXED_CLOCK);
        FetchOutcome zwspOutcome = zwspClient.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(zwspOutcome.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(zwspOutcome.errorCode()).isEqualTo("GITHUB_CONFIG_INVALID");
        assertThat(zwspOutcome.errorDetail())
                .doesNotContain("ghp_secret")
                .doesNotContain("Bearer")
                .doesNotContain("\u200B");

        verifyNoInteractions(http);
    }

    @Test
    void ignoresCorruptPreviousEtagAndFetchesFreshRelease() throws Exception {
        var capturedRequest = new AtomicReference<HttpRequest>();
        var http = mock(HttpClient.class);
        String payload = "[{\"tag_name\":\"v2.0.0\",\"name\":\"2.0.0\",\"draft\":false,\"prerelease\":false}]";
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    capturedRequest.set(req);
                    return textResponse(req, 200, payload, Map.of("ETag", List.of("\"etag-fresh\"")));
                });

        var client = new GitHubReleaseClient(
                properties("https://api.github.com", ""), json, http, FIXED_CLOCK, false);
        FetchOutcome outcome = client.fetchLatest(UpdateChannel.STABLE, "\"etag\r\nbad\"");

        assertThat(outcome.status()).isEqualTo(FetchStatus.OK);
        assertThat(outcome.etag()).isEqualTo("\"etag-fresh\"");
        assertThat(outcome.latestRelease()).isNotNull();
        assertThat(outcome.latestRelease().tagName()).isEqualTo("v2.0.0");
        assertThat(capturedRequest.get()).isNotNull();
        assertThat(capturedRequest.get().headers().firstValue("If-None-Match")).isEmpty();

        // Also ensure corrupt cached ETag is not preserved if 200 arrives without an ETag header.
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, payload, Map.of()));
        FetchOutcome noEtagOutcome = client.fetchLatest(UpdateChannel.STABLE, "\"etag\r\nbad\"");
        assertThat(noEtagOutcome.status()).isEqualTo(FetchStatus.OK);
        assertThat(noEtagOutcome.etag()).isNull();
    }

    @Test
    void redactsTokenWithWhitespaceOrRegexCharactersInExceptionMessages() throws Exception {
        var http = mock(HttpClient.class);
        var client = new GitHubReleaseClient(
                properties("https://api.github.com", "  ghp_secret$1\\token  "), json, http, FIXED_CLOCK);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenThrow(new ConnectException("connect failed using Bearer ghp_secret$1\\token\r\non host"));

        FetchOutcome outcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(outcome.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(outcome.errorCode()).isEqualTo("GITHUB_UNREACHABLE");
        assertThat(outcome.errorDetail())
                .doesNotContain("ghp_secret$1\\token")
                .doesNotContain("\r")
                .doesNotContain("\n")
                .contains("[REDACTED]");
    }

    @Test
    void followsLinkNextPaginationAndLatestFallbackForStableBehindPrereleasesAndAcceptsUppercaseV() throws Exception {
        StringBuilder page1Json = new StringBuilder("[");
        for (int i = 1; i <= 30; i++) {
            if (i > 1) {
                page1Json.append(',');
            }
            page1Json.append("{\"tag_name\":\"v2.0.0-rc.").append(i)
                    .append("\",\"draft\":false,\"prerelease\":true}");
        }
        page1Json.append(']');
        String page2Json = "[{\"tag_name\":\"V1.4.0\",\"name\":\"1.4.0\",\"draft\":false,\"prerelease\":false}]";

        var http = mock(HttpClient.class);
        var requests = new AtomicInteger();
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    int call = requests.incrementAndGet();
                    if (req.uri().toString().contains("page=2")) {
                        return textResponse(req, 200, page2Json, Map.of());
                    }
                    assertThat(call).isEqualTo(1);
                    return textResponse(req, 200, page1Json.toString(), Map.of(
                            "ETag", List.of("\"page1-etag\""),
                            "Link", List.of("<https://api.github.com/repos/johntao2004/Humite/releases?per_page=30&page=2>; rel=\"next\"")
                    ));
                });

        var client = new GitHubReleaseClient(properties("https://api.github.com", ""), json, http, FIXED_CLOCK, false);
        FetchOutcome paginated = client.fetchLatest(UpdateChannel.STABLE, "\"prev\"");
        assertThat(paginated.status()).isEqualTo(FetchStatus.OK);
        assertThat(paginated.etag()).isEqualTo("\"page1-etag\"");
        assertThat(paginated.latestRelease()).isNotNull();
        assertThat(paginated.latestRelease().tagName()).isEqualTo("V1.4.0");
        assertThat(paginated.latestRelease().version()).isEqualByComparingTo(SemVer.parse("1.4.0"));
        assertThat(requests.get()).isEqualTo(2);

        // If >=5 pages contain only prereleases, fallback to /releases/latest finds the latest stable release.
        var latestFallbackHttp = mock(HttpClient.class);
        var fallbackCalls = new AtomicInteger();
        when(latestFallbackHttp.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    int n = fallbackCalls.incrementAndGet();
                    if (req.uri().getPath().endsWith("/releases/latest")) {
                        return textResponse(req, 200,
                                "{\"tag_name\":\"v1.3.5\",\"name\":\"1.3.5\",\"draft\":false,\"prerelease\":false}",
                                Map.of());
                    }
                    return textResponse(req, 200, page1Json.toString(), Map.of(
                            "Link", List.of("<https://api.github.com/repos/johntao2004/Humite/releases?per_page=30&page="
                                    + (n + 1) + ">; rel=\"next\"")));
                });
        var fallbackClient = new GitHubReleaseClient(
                properties("https://api.github.com", ""), json, latestFallbackHttp, FIXED_CLOCK, false);
        FetchOutcome fallbackOutcome = fallbackClient.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(fallbackOutcome.status()).isEqualTo(FetchStatus.OK);
        assertThat(fallbackOutcome.latestRelease()).isNotNull();
        assertThat(fallbackOutcome.latestRelease().tagName()).isEqualTo("v1.3.5");
        assertThat(fallbackCalls.get()).isEqualTo(6);
    }

    @Test
    void handlesDeflateDecompressionBombsRfc1123RetryAfterRedirectsInterruptsInvalidConfigAndNullFields()
            throws Exception {
        var http = mock(HttpClient.class);
        var client = new GitHubReleaseClient(properties("https://api.github.com", ""), json, http, FIXED_CLOCK, false);

        // 1. Valid deflate payload
        byte[] deflated = deflate("[{\"tag_name\":\"v1.5.0\",\"draft\":false,\"prerelease\":false}]");
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> bytesResponse(
                        inv.getArgument(0), 200, deflated, Map.of("Content-Encoding", List.of("deflate"))));
        FetchOutcome deflateOk = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(deflateOk.status()).isEqualTo(FetchStatus.OK);
        assertThat(deflateOk.latestRelease().tagName()).isEqualTo("v1.5.0");

        // 2. Gzip decompression bomb exceeding MAX_RESPONSE_BYTES
        byte[] bomb = gzip("[" + " ".repeat(GitHubReleaseClient.MAX_RESPONSE_BYTES + 128) + "]");
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> bytesResponse(
                        inv.getArgument(0), 200, bomb, Map.of("Content-Encoding", List.of("gzip"))));
        FetchOutcome bombOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(bombOutcome.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(bombOutcome.errorCode()).isEqualTo("GITHUB_RESPONSE_TOO_LARGE");

        // 3. Retry-After RFC-1123 HTTP-date
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 429, "{}",
                        Map.of("Retry-After", List.of("Mon, 23 Nov 2026 12:15:00 GMT"))));
        FetchOutcome httpDateOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(httpDateOutcome.status()).isEqualTo(FetchStatus.RATE_LIMITED);
        assertThat(httpDateOutcome.rateLimitResetAt()).isEqualTo(OffsetDateTime.parse("2026-11-23T12:15:00Z"));

        // 4. Content-Length > MAX_RESPONSE_BYTES early reject + malformed Content-Length fallback
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, "[]",
                        Map.of("Content-Length", List.of(String.valueOf(GitHubReleaseClient.MAX_RESPONSE_BYTES + 1)))));
        FetchOutcome declaredTooLarge = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(declaredTooLarge.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(declaredTooLarge.errorCode()).isEqualTo("GITHUB_RESPONSE_TOO_LARGE");

        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200,
                        "[{\"tag_name\":\"v1.6.0\",\"draft\":false,\"prerelease\":false}]",
                        Map.of("Content-Length", List.of("not-a-number"))));
        FetchOutcome malformedLength = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(malformedLength.status()).isEqualTo(FetchStatus.OK);
        assertThat(malformedLength.latestRelease().tagName()).isEqualTo("v1.6.0");

        // 5. HTTP 302 redirect rejection
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 302, "", Map.of("Location", List.of("https://evil.test"))));
        FetchOutcome redirectOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(redirectOutcome.status()).isEqualTo(FetchStatus.UNAVAILABLE);
        assertThat(redirectOutcome.errorCode()).isEqualTo("GITHUB_HTTP_302");

        // 6. InterruptedException restores interrupt flag and returns GITHUB_INTERRUPTED
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenThrow(new InterruptedException("interrupted"));
        try {
            FetchOutcome interrupted = client.fetchLatest(UpdateChannel.STABLE, null);
            assertThat(interrupted.status()).isEqualTo(FetchStatus.UNAVAILABLE);
            assertThat(interrupted.errorCode()).isEqualTo("GITHUB_INTERRUPTED");
            assertThat(Thread.currentThread().isInterrupted()).isTrue();
        } finally {
            Thread.interrupted();
        }

        // 7. Invalid githubApiBaseUrl schemes or missing host
        var ftpClient = new GitHubReleaseClient(properties("ftp://api.github.com", ""), json, http, FIXED_CLOCK);
        assertThat(ftpClient.fetchLatest(UpdateChannel.STABLE, null).errorCode()).isEqualTo("GITHUB_CONFIG_INVALID");
        var noHostClient = new GitHubReleaseClient(properties("https:///releases", ""), json, http, FIXED_CLOCK);
        assertThat(noHostClient.fetchLatest(UpdateChannel.STABLE, null).errorCode()).isEqualTo("GITHUB_CONFIG_INVALID");

        // 8. Null/malformed fields + oversized ETag (>255) & oversized tag (>100)
        String longEtag = "\"" + "e".repeat(260) + "\"";
        String longTag = "v1.0.0-" + "a".repeat(100);
        String mixedPayload = """
                [
                  {"tag_name": null, "name": null, "body": null, "html_url": null, "published_at": null},
                  {"tag_name": "%s", "draft": false, "prerelease": false},
                  {"tag_name": "v1.7.0", "name": null, "body": null, "html_url": null, "published_at": "not-an-iso-date", "draft": false, "prerelease": false}
                ]
                """.formatted(longTag);
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> textResponse(inv.getArgument(0), 200, mixedPayload, Map.of("ETag", List.of(longEtag))));
        FetchOutcome mixedOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(mixedOutcome.status()).isEqualTo(FetchStatus.OK);
        assertThat(mixedOutcome.etag()).isNull();
        assertThat(mixedOutcome.latestRelease()).isNotNull();
        assertThat(mixedOutcome.latestRelease().tagName()).isEqualTo("v1.7.0");
        assertThat(mixedOutcome.latestRelease().publishedAt()).isNull();
    }

    @Test
    void keylessClientReadsStaticManifestAndCachesWithPrefixedEtagWithoutCallingApi() throws Exception {
        var http = mock(HttpClient.class);
        var requests = new java.util.ArrayList<HttpRequest>();
        String manifestJson = """
                {
                  "schemaVersion": 1,
                  "stable": {
                    "tagName": "v1.1.0",
                    "name": "Humite v1.1.0",
                    "body": "## Release 1.1.0\\n- Keyless updates",
                    "htmlUrl": "https://github.com/johntao2004/Humite/releases/tag/v1.1.0",
                    "prerelease": false,
                    "publishedAt": "2026-12-06T12:00:00Z"
                  },
                  "prerelease": {
                    "tagName": "v1.2.0-rc.1",
                    "name": "Humite v1.2.0-rc.1",
                    "body": "RC notes",
                    "htmlUrl": "https://github.com/johntao2004/Humite/releases/tag/v1.2.0-rc.1",
                    "prerelease": true,
                    "publishedAt": "2026-12-06T15:00:00Z"
                  }
                }
                """;
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    requests.add(req);
                    if (req.headers().firstValue("If-None-Match").isPresent()) {
                        return textResponse(req, 304, "", Map.of("ETag", List.of("\"m-v1\"")));
                    }
                    return textResponse(req, 200, manifestJson, Map.of("ETag", List.of("\"m-v1\"")));
                });

        var client = new GitHubReleaseClient(properties("https://api.github.com", ""), json, http, FIXED_CLOCK);
        FetchOutcome stable = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(stable.status()).isEqualTo(FetchStatus.OK);
        assertThat(stable.etag()).isEqualTo("m:\"m-v1\"");
        assertThat(stable.latestRelease().tagName()).isEqualTo("v1.1.0");
        assertThat(requests.getFirst().uri().toString())
                .isEqualTo("https://raw.githubusercontent.com/johntao2004/Humite/updates/updates.json");
        assertThat(requests.getFirst().headers().firstValue("Authorization")).isEmpty();

        FetchOutcome notModified = client.fetchLatest(UpdateChannel.PRERELEASE, stable.etag());
        assertThat(notModified.status()).isEqualTo(FetchStatus.NOT_MODIFIED);
        assertThat(notModified.etag()).isEqualTo("m:\"m-v1\"");
        assertThat(requests.get(1).headers().firstValue("If-None-Match")).contains("\"m-v1\"");

        FetchOutcome pre = client.fetchLatest(UpdateChannel.PRERELEASE, null);
        assertThat(pre.status()).isEqualTo(FetchStatus.OK);
        assertThat(pre.latestRelease().tagName()).isEqualTo("v1.2.0-rc.1");
        assertThat(pre.latestRelease().prerelease()).isTrue();
    }

    @Test
    void keylessClientFallsBackFromMissingManifestToPublicAtomFeedAndRejectsXxe() throws Exception {
        String atomXml = """
                <?xml version="1.0" encoding="UTF-8"?>
                <feed xmlns="http://www.w3.org/2005/Atom">
                  <title>Release notes from Humite</title>
                  <entry>
                    <id>tag:github.com,2008:Repository/1/v1.2.0-rc.1</id>
                    <updated>2026-12-06T16:00:00Z</updated>
                    <link rel="alternate" type="text/html" href="https://github.com/johntao2004/Humite/releases/tag/v1.2.0-rc.1"/>
                    <title>Humite v1.2.0 RC1</title>
                    <content type="html">&lt;p&gt;Preview build&lt;/p&gt;</content>
                  </entry>
                  <entry>
                    <id>tag:github.com,2008:Repository/1/v1.1.0</id>
                    <updated>2026-12-06T14:00:00Z</updated>
                    <link rel="alternate" type="text/html" href="https://github.com/johntao2004/Humite/releases/tag/v1.1.0"/>
                    <title>Humite v1.1.0</title>
                    <content type="html">&lt;h2&gt;Highlights&lt;/h2&gt;&lt;ul&gt;&lt;li&gt;One-click NAS upgrade&lt;/li&gt;&lt;/ul&gt;</content>
                  </entry>
                </feed>
                """;
        var http = mock(HttpClient.class);
        var uris = new java.util.ArrayList<String>();
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    uris.add(req.uri().toString());
                    if (req.uri().toString().endsWith("/updates.json")) {
                        return textResponse(req, 404, "not found", Map.of());
                    }
                    if (req.headers().firstValue("If-None-Match").orElse("").contains("\"atom-etag\"")) {
                        return textResponse(req, 304, "", Map.of("ETag", List.of("\"atom-etag\"")));
                    }
                    return textResponse(req, 200, atomXml, Map.of("ETag", List.of("\"atom-etag\"")));
                });

        var client = new GitHubReleaseClient(properties("https://api.github.com", ""), json, http, FIXED_CLOCK);
        FetchOutcome stable = client.fetchLatest(UpdateChannel.STABLE, "m:\"stale-manifest-etag\"");
        assertThat(stable.status()).isEqualTo(FetchStatus.OK);
        assertThat(stable.etag()).isEqualTo("a:\"atom-etag\"");
        assertThat(stable.latestRelease().tagName()).isEqualTo("v1.1.0");
        assertThat(stable.latestRelease().body()).contains("Highlights").contains("One-click NAS upgrade");
        assertThat(uris).containsExactly(
                "https://raw.githubusercontent.com/johntao2004/Humite/updates/updates.json",
                "https://github.com/johntao2004/Humite/releases.atom");

        FetchOutcome notModAtom = client.fetchLatest(UpdateChannel.STABLE, stable.etag());
        assertThat(notModAtom.status()).isEqualTo(FetchStatus.NOT_MODIFIED);
        assertThat(notModAtom.etag()).isEqualTo("a:\"atom-etag\"");

        FetchOutcome prerelease = client.fetchLatest(UpdateChannel.PRERELEASE, null);
        assertThat(prerelease.status()).isEqualTo(FetchStatus.OK);
        assertThat(prerelease.latestRelease().tagName()).isEqualTo("v1.2.0-rc.1");

        // Malicious XXE DOCTYPE must be rejected cleanly
        when(http.send(any(HttpRequest.class), ArgumentMatchers.<HttpResponse.BodyHandler<InputStream>>any()))
                .thenAnswer(inv -> {
                    HttpRequest req = inv.getArgument(0);
                    if (req.uri().toString().endsWith("/updates.json")) {
                        return textResponse(req, 404, "not found", Map.of());
                    }
                    if (req.uri().toString().endsWith("/releases.atom")) {
                        return textResponse(req, 200, "<?xml version=\"1.0\"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM \"file:///etc/passwd\">]><feed xmlns=\"http://www.w3.org/2005/Atom\"/>", Map.of());
                    }
                    return textResponse(req, 403, "{}", Map.of("X-RateLimit-Remaining", List.of("0")));
                });
        FetchOutcome xxeOutcome = client.fetchLatest(UpdateChannel.STABLE, null);
        assertThat(xxeOutcome.status()).isEqualTo(FetchStatus.INVALID_RESPONSE);
        assertThat(xxeOutcome.errorCode()).isEqualTo("GITHUB_INVALID_PAYLOAD");
    }

    private static HumiteProperties properties(String baseUrl, String token) {
        var updates = new HumiteProperties.Updates(
                "johntao2004", "Humite", baseUrl, token, "", null,
                Duration.ofSeconds(5), Duration.ofMinutes(15), "auto", "", "/var/run/docker.sock", ""
        );
        return new HumiteProperties(
                null, null, null, null, null, null, null, null, null, null, null, updates
        );
    }

    private static byte[] gzip(String text) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (GZIPOutputStream gz = new GZIPOutputStream(baos)) {
            gz.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return baos.toByteArray();
    }

    private static byte[] deflate(String text) throws IOException {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (DeflaterOutputStream def = new DeflaterOutputStream(baos)) {
            def.write(text.getBytes(StandardCharsets.UTF_8));
        }
        return baos.toByteArray();
    }

    private static HttpResponse<InputStream> textResponse(
            HttpRequest request, int status, String body, Map<String, List<String>> headers) {
        return bytesResponse(request, status, body.getBytes(StandardCharsets.UTF_8), headers);
    }

    private static HttpResponse<InputStream> bytesResponse(
            HttpRequest request, int status, byte[] body, Map<String, List<String>> headers) {
        return new TestResponse<>(status, request, new ByteArrayInputStream(body), HttpHeaders.of(headers, (k, v) -> true));
    }

    private record TestResponse<T>(
            int statusCode, HttpRequest request, T body, HttpHeaders headers) implements HttpResponse<T> {
        @Override public Optional<HttpResponse<T>> previousResponse() { return Optional.empty(); }
        @Override public Optional<SSLSession> sslSession() { return Optional.empty(); }
        @Override public URI uri() { return request.uri(); }
        @Override public HttpClient.Version version() { return HttpClient.Version.HTTP_1_1; }
    }
}
