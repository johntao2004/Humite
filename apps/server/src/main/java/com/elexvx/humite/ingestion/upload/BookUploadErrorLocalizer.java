package com.elexvx.humite.ingestion.upload;

import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Properties;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Re-localizes persisted {@code book_uploads.error_detail} strings into the caller's active locale.
 */
final class BookUploadErrorLocalizer {
    private static final Logger LOG = LoggerFactory.getLogger(BookUploadErrorLocalizer.class);
    private static final int MAX_BOUNDED_LENGTH = 500;
    private static final String ARG_SENTINEL = "\u0000ARG0\u0000";
    private static final String BUNDLE_RESOURCE = "/messages.properties";

    private static final List<String> SINGLE_ARG_KEYS = List.of(
            "error.enrichment.interrupted_provider",
            "error.enrichment.provider_http_status",
            "error.metadata.invalid_field",
            "error.metadata_term.invalid_with_limit"
    );

    private BookUploadErrorLocalizer() {}

    static String resolve(HumiteMessages messages, String errorCode, String rawDetail) {
        if (errorCode == null || errorCode.isBlank()) {
            return rawDetail;
        }
        HumiteMessages resolvedMessages = messages == null ? HumiteMessages.defaultInstance() : messages;
        return switch (errorCode) {
            case "DUPLICATE_UPLOAD" -> resolvedMessages.get("error.upload.duplicate_pending");
            case "ENRICHMENT_FAILED" -> resolvedMessages.get("error.upload.enrichment_failed");
            case "AI_MATCH_FAILED" -> resolvedMessages.get("error.upload.ai_match_failed");
            case "MATCH_NO_RESULTS" -> isBlank(rawDetail)
                    || "error.upload.match_no_results".equals(LookupIndex.INSTANCE.staticTextToKey().get(rawDetail))
                    ? resolvedMessages.get("error.upload.match_no_results")
                    : rawDetail;
            case "MATCH_FAILED" -> resolveMatchFailed(resolvedMessages, rawDetail);
            case "MATCH_PARTIAL" -> rawDetail;
            case "INSPECTION_FAILED" -> resolveKnownOrFallback(
                    resolvedMessages, rawDetail, "error.upload.inspection_failed");
            case "UPLOAD_FAILED", "COMMIT_FAILED" -> resolveKnownOrFallback(
                    resolvedMessages, rawDetail, "error.upload.operation_failed");
            default -> resolveKnownDetail(resolvedMessages, rawDetail).orElse(rawDetail);
        };
    }

    private static String resolveMatchFailed(HumiteMessages messages, String rawDetail) {
        if (isBlank(rawDetail)) {
            return messages.get("error.upload.match_failed", messages.get("error.upload.operation_failed"));
        }
        Optional<String> extracted = extractMatch(rawDetail, LookupIndex.INSTANCE.matchFailedPatterns());
        if (extracted.isPresent()) {
            String inner = resolveKnownDetail(messages, extracted.get()).orElse(extracted.get());
            return bound(messages.get("error.upload.match_failed", inner));
        }
        return rawDetail;
    }

    private static String resolveKnownOrFallback(HumiteMessages messages, String rawDetail, String fallbackKey) {
        if (isBlank(rawDetail)) {
            return messages.get(fallbackKey);
        }
        return resolveKnownDetail(messages, rawDetail)
                .map(BookUploadErrorLocalizer::bound)
                .orElse(rawDetail);
    }

    private static Optional<String> resolveKnownDetail(HumiteMessages messages, String rawDetail) {
        if (isBlank(rawDetail)) {
            return Optional.empty();
        }
        String staticKey = LookupIndex.INSTANCE.staticTextToKey().get(rawDetail);
        if (staticKey != null) {
            return Optional.of(messages.get(staticKey));
        }
        for (TemplateRule rule : LookupIndex.INSTANCE.singleArgRules()) {
            Optional<String> arg = extractMatch(rawDetail, rule.patterns());
            if (arg.isPresent()) {
                return Optional.of(messages.get(rule.key(), arg.get()));
            }
        }
        return Optional.empty();
    }

    private static Optional<String> extractMatch(String rawDetail, List<Pattern> patterns) {
        for (Pattern pattern : patterns) {
            Matcher matcher = pattern.matcher(rawDetail);
            if (matcher.matches()) {
                return Optional.of(matcher.group(1));
            }
        }
        return Optional.empty();
    }

    private static String bound(String value) {
        if (value == null) {
            return null;
        }
        return value.substring(0, Math.min(MAX_BOUNDED_LENGTH, value.length()));
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    private static int keyPriority(String key) {
        if (key.startsWith("error.upload.")) {
            return 0;
        }
        if (key.startsWith("error.epub.")) {
            return 1;
        }
        return 2;
    }

    private record TemplateRule(String key, List<Pattern> patterns) {}

    private record LookupIndex(
            Map<String, String> staticTextToKey,
            List<TemplateRule> singleArgRules,
            List<Pattern> matchFailedPatterns) {
        private static final LookupIndex INSTANCE = build();

        private static LookupIndex build() {
            HumiteMessages defaultMessages = HumiteMessages.defaultInstance();
            List<String> errorKeys = discoverStaticErrorKeys();
            Map<String, String> textToKey = new LinkedHashMap<>();
            List<Locale> supportedLocales = List.of(RequestLocaleResolver.ZH_CN, RequestLocaleResolver.EN);

            for (String key : errorKeys) {
                for (Locale locale : supportedLocales) {
                    String resolved = defaultMessages.get(locale, key);
                    if (!isBlank(resolved)) {
                        textToKey.putIfAbsent(resolved, key);
                        textToKey.putIfAbsent(bound(resolved), key);
                    }
                }
            }

            List<TemplateRule> rules = new ArrayList<>(SINGLE_ARG_KEYS.size());
            for (String key : SINGLE_ARG_KEYS) {
                rules.add(new TemplateRule(key, compilePatterns(defaultMessages, supportedLocales, key)));
            }
            List<Pattern> matchFailed = compilePatterns(defaultMessages, supportedLocales, "error.upload.match_failed");
            return new LookupIndex(Map.copyOf(textToKey), List.copyOf(rules), List.copyOf(matchFailed));
        }

        private static List<String> discoverStaticErrorKeys() {
            Properties props = new Properties();
            try (InputStream stream = BookUploadErrorLocalizer.class.getResourceAsStream(BUNDLE_RESOURCE)) {
                if (stream == null) {
                    LOG.warn("Message bundle {} not found on classpath; static error localization disabled",
                            BUNDLE_RESOURCE);
                    return List.of();
                }
                props.load(new InputStreamReader(stream, StandardCharsets.UTF_8));
            } catch (IOException ex) {
                LOG.warn("Failed to read {} for error localization index", BUNDLE_RESOURCE, ex);
                return List.of();
            }

            return props.stringPropertyNames().stream()
                    .filter(key -> key.startsWith("error."))
                    .filter(key -> {
                        String template = props.getProperty(key, "");
                        return !template.contains("{");
                    })
                    .sorted(Comparator.comparingInt(BookUploadErrorLocalizer::keyPriority)
                            .thenComparing(Comparator.naturalOrder()))
                    .toList();
        }

        private static List<Pattern> compilePatterns(
                HumiteMessages messages,
                List<Locale> locales,
                String key) {
            List<Pattern> patterns = new ArrayList<>(locales.size());
            for (Locale locale : locales) {
                String template = messages.get(locale, key, ARG_SENTINEL);
                int idx = template.indexOf(ARG_SENTINEL);
                if (idx >= 0) {
                    String prefix = template.substring(0, idx);
                    String suffix = template.substring(idx + ARG_SENTINEL.length());
                    patterns.add(Pattern.compile(
                            "^" + Pattern.quote(prefix) + "(.*)" + Pattern.quote(suffix) + "$",
                            Pattern.DOTALL));
                }
            }
            return List.copyOf(patterns);
        }
    }
}
