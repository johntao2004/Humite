package com.elexvx.humite.common;

import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;

// 按优先级解析请求语言：用户偏好 > X-Humite-Locale > Accept-Language > 站点默认 > zh-CN。
// Resolves request locale by precedence: user preference > X-Humite-Locale > Accept-Language > site default > zh-CN.
@Component
public class RequestLocaleResolver {
    private static final Logger LOG = LoggerFactory.getLogger(RequestLocaleResolver.class);

    public static final Locale ZH_CN = Locale.SIMPLIFIED_CHINESE;
    public static final Locale EN = Locale.ENGLISH;
    public static final String HEADER_X_HUMITE_LOCALE = "X-Humite-Locale";
    public static final String RESOLVED_LOCALE_ATTRIBUTE = RequestLocaleResolver.class.getName() + ".RESOLVED_LOCALE";

    private static volatile RequestLocaleResolver defaultInstance;

    private final UserRepository users;
    private final SiteSettingsService siteSettings;

    @Autowired
    public RequestLocaleResolver(
            ObjectProvider<UserRepository> usersProvider,
            ObjectProvider<SiteSettingsService> siteSettingsProvider) {
        this(
                usersProvider == null ? null : usersProvider.getIfAvailable(),
                siteSettingsProvider == null ? null : siteSettingsProvider.getIfAvailable());
    }

    public RequestLocaleResolver(UserRepository users, SiteSettingsService siteSettings) {
        this.users = users;
        this.siteSettings = siteSettings;
    }

    public static RequestLocaleResolver defaultInstance() {
        RequestLocaleResolver current = defaultInstance;
        if (current == null) {
            synchronized (RequestLocaleResolver.class) {
                current = defaultInstance;
                if (current == null) {
                    current = new RequestLocaleResolver((UserRepository) null, (SiteSettingsService) null);
                    defaultInstance = current;
                }
            }
        }
        return current;
    }

    public Locale resolveLocale(HttpServletRequest request) {
        if (request == null) {
            return ZH_CN;
        }
        if (request.getAttribute(RESOLVED_LOCALE_ATTRIBUTE) instanceof Locale cached) {
            return cached;
        }
        return resolveAuthenticatedUserLocale()
                .or(() -> resolveHeaderLocale(request))
                .or(this::resolveSiteDefaultLocale)
                .orElse(ZH_CN);
    }

    public static Locale resolveFromHeaders(HttpServletRequest request) {
        return resolveHeaderLocale(request).orElse(null);
    }

    public static Locale normalizeCanonicalTag(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if ("zh-CN".equalsIgnoreCase(trimmed)) {
            return ZH_CN;
        }
        if ("en".equalsIgnoreCase(trimmed)) {
            return EN;
        }
        return null;
    }

    public static String toCanonicalTag(Locale locale) {
        if (locale != null && EN.getLanguage().equalsIgnoreCase(locale.getLanguage())) {
            return "en";
        }
        return "zh-CN";
    }

    static Locale resolveAcceptLanguage(String headerValue) {
        if (headerValue == null || headerValue.isBlank()) {
            return null;
        }
        return resolveAcceptLanguage(Collections.enumeration(List.of(headerValue))).orElse(null);
    }

    private static Optional<Locale> resolveHeaderLocale(HttpServletRequest request) {
        if (request == null) {
            return Optional.empty();
        }
        Locale explicit = normalizeCanonicalTag(request.getHeader(HEADER_X_HUMITE_LOCALE));
        if (explicit != null) {
            return Optional.of(explicit);
        }
        return resolveAcceptLanguage(request.getHeaders("Accept-Language"));
    }

    private static Optional<Locale> resolveAcceptLanguage(Enumeration<String> headers) {
        if (headers == null) {
            return Optional.empty();
        }
        List<LanguageCandidate> candidates = new ArrayList<>();
        int index = 0;
        while (headers.hasMoreElements()) {
            String header = headers.nextElement();
            if (header == null || header.isBlank()) {
                continue;
            }
            for (String token : header.split(",")) {
                String entry = token.trim();
                if (entry.isEmpty()) {
                    continue;
                }
                String[] parts = entry.split(";", -1);
                if (parts.length == 0) {
                    continue;
                }
                String tag = parts[0].trim().toLowerCase(Locale.ROOT);
                if (tag.isEmpty() || "*".equals(tag)) {
                    continue;
                }
                double weight = parseQualityWeight(parts);
                if (weight <= 0.0) {
                    continue;
                }
                Optional<Locale> matched = matchPrimarySubtag(tag);
                if (matched.isPresent()) {
                    candidates.add(new LanguageCandidate(matched.get(), weight, index++));
                }
            }
        }
        if (candidates.isEmpty()) {
            return Optional.empty();
        }
        candidates.sort(Comparator.comparingDouble(LanguageCandidate::weight).reversed()
                .thenComparingInt(LanguageCandidate::order));
        return Optional.of(candidates.get(0).locale());
    }

    private static double parseQualityWeight(String[] parts) {
        double weight = 1.0;
        for (int i = 1; i < parts.length; i++) {
            String param = parts[i].trim();
            if (param.length() >= 2 && (param.startsWith("q=") || param.startsWith("Q="))) {
                try {
                    double parsed = Double.parseDouble(param.substring(2).trim());
                    if (Double.isNaN(parsed) || parsed < 0.0 || parsed > 1.0) {
                        return -1.0;
                    }
                    weight = parsed;
                } catch (NumberFormatException ignored) {
                    return -1.0;
                }
            }
        }
        return weight;
    }

    private static Optional<Locale> matchPrimarySubtag(String lowerTag) {
        int dash = lowerTag.indexOf('-');
        int underscore = lowerTag.indexOf('_');
        int split = -1;
        if (dash > 0 && underscore > 0) {
            split = Math.min(dash, underscore);
        } else if (dash > 0) {
            split = dash;
        } else if (underscore > 0) {
            split = underscore;
        }
        String primary = split > 0 ? lowerTag.substring(0, split) : lowerTag;
        if ("zh".equals(primary)) {
            return Optional.of(ZH_CN);
        }
        if ("en".equals(primary)) {
            return Optional.of(EN);
        }
        return Optional.empty();
    }

    private Optional<Locale> resolveAuthenticatedUserLocale() {
        if (users == null) {
            return Optional.empty();
        }
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !auth.isAuthenticated() || auth instanceof AnonymousAuthenticationToken) {
            return Optional.empty();
        }
        String username = auth.getName();
        if (username == null || username.isBlank()) {
            return Optional.empty();
        }
        try {
            Optional<HumiteUser> user = users.findByUsername(username);
            if (user.isPresent()) {
                return Optional.ofNullable(normalizeCanonicalTag(user.get().preferredLanguage()));
            }
        } catch (RuntimeException ex) {
            // Fail open when database is unavailable or uninitialized.
            LOG.debug("Failed to resolve authenticated user preferred locale", ex);
        }
        return Optional.empty();
    }

    private Optional<Locale> resolveSiteDefaultLocale() {
        if (siteSettings == null) {
            return Optional.empty();
        }
        try {
            SiteSettingsService.Settings current = siteSettings.current();
            if (current != null) {
                return Optional.ofNullable(normalizeCanonicalTag(current.defaultLanguage()));
            }
        } catch (RuntimeException ex) {
            // Fail open during pre-initialization or database outages.
            LOG.debug("Failed to resolve site default locale", ex);
        }
        return Optional.empty();
    }

    private record LanguageCandidate(Locale locale, double weight, int order) {}
}
