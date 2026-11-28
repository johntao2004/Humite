package com.elexvx.humite.common;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.SiteSettingsService;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import jakarta.servlet.ServletException;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;

class RequestLocaleResolverTest {
    @AfterEach
    void cleanup() {
        SecurityContextHolder.clearContext();
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void authenticatedUserPreferredLanguageOverridesHeadersAndSiteDefault() {
        var users = mock(UserRepository.class);
        var siteSettings = mock(SiteSettingsService.class);
        when(users.findByUsername("alice")).thenReturn(Optional.of(userWithLocale("alice", "en")));
        when(siteSettings.current()).thenReturn(siteSettings("zh-CN"));
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("alice", null, List.of()));

        var request = new MockHttpServletRequest("GET", "/api/v1/books");
        request.addHeader("X-Humite-Locale", "zh-CN");
        request.addHeader("Accept-Language", "zh-CN,zh;q=0.9");

        var resolver = new RequestLocaleResolver(users, siteSettings);
        assertThat(resolver.resolveLocale(request)).isEqualTo(Locale.ENGLISH);
    }

    @Test
    void unsetUserPreferredLanguageAndAnonymousFallThroughToHeadersAndSiteDefault() {
        var users = mock(UserRepository.class);
        var siteSettings = mock(SiteSettingsService.class);
        when(users.findByUsername("bob")).thenReturn(Optional.of(userWithLocale("bob", null)));
        when(siteSettings.current()).thenReturn(siteSettings("en"));
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("bob", null, List.of()));

        var resolver = new RequestLocaleResolver(users, siteSettings);

        var withExplicitHeader = new MockHttpServletRequest("GET", "/api/v1/books");
        withExplicitHeader.addHeader("X-Humite-Locale", "ZH-cn");
        withExplicitHeader.addHeader("Accept-Language", "en-US,en;q=0.9");
        assertThat(resolver.resolveLocale(withExplicitHeader)).isEqualTo(Locale.SIMPLIFIED_CHINESE);

        var withInvalidExplicitHeader = new MockHttpServletRequest("GET", "/api/v1/books");
        withInvalidExplicitHeader.addHeader("X-Humite-Locale", "fr");
        withInvalidExplicitHeader.addHeader("Accept-Language", "en-GB;q=0.8, zh-CN;q=0.4");
        assertThat(resolver.resolveLocale(withInvalidExplicitHeader)).isEqualTo(Locale.ENGLISH);

        SecurityContextHolder.getContext().setAuthentication(new AnonymousAuthenticationToken(
                "key", "anon", List.of(new SimpleGrantedAuthority("ROLE_ANONYMOUS"))));
        var noHeaders = new MockHttpServletRequest("GET", "/api/v1/books");
        // MockHttpServletRequest.getLocale() defaults to ENGLISH, which MUST NOT bypass site_settings.
        assertThat(noHeaders.getLocale()).isEqualTo(Locale.ENGLISH);
        assertThat(resolver.resolveLocale(noHeaders)).isEqualTo(Locale.ENGLISH);

        when(siteSettings.current()).thenReturn(siteSettings("zh-CN"));
        assertThat(resolver.resolveLocale(new MockHttpServletRequest("GET", "/api/v1/books")))
                .isEqualTo(Locale.SIMPLIFIED_CHINESE);
    }

    @Test
    void acceptLanguageParsesQualityWeightsPrimarySubtagsAndMalformedEntries() {
        var siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(siteSettings("en"));
        var resolver = new RequestLocaleResolver(null, siteSettings);

        assertThat(resolveWithAcceptLanguage(resolver, "en;q=0.5, zh-TW;q=0.9")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, "zh-CN;q=0.4, en-GB;q=0.8")).isEqualTo(Locale.ENGLISH);
        assertThat(resolveWithAcceptLanguage(resolver, "en;q=0, zh-Hant;q=0.5")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, "en-US, zh-CN")).isEqualTo(Locale.ENGLISH);
        assertThat(resolveWithAcceptLanguage(resolver, "en;q=invalid, zh-HK;q=0.7")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, "fr-FR, ja;q=0.9")).isEqualTo(Locale.ENGLISH);
    }

    @Test
    void acceptLanguageIgnoresSemicolonOnlyEntriesWithoutThrowing() {
        var siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(siteSettings("zh-CN"));
        var resolver = new RequestLocaleResolver(null, siteSettings);

        assertThat(resolveWithAcceptLanguage(resolver, ";;;")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, ";")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, ", , ,")).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        assertThat(resolveWithAcceptLanguage(resolver, "en;q=0.5, ;;;")).isEqualTo(Locale.ENGLISH);
        assertThat(resolveWithAcceptLanguage(resolver, ";;;, zh-TW;q=0.4")).isEqualTo(Locale.SIMPLIFIED_CHINESE);

        when(siteSettings.current()).thenReturn(siteSettings("en"));
        assertThat(resolveWithAcceptLanguage(resolver, ";;;")).isEqualTo(Locale.ENGLISH);
        assertThat(resolveWithAcceptLanguage(resolver, ";")).isEqualTo(Locale.ENGLISH);
    }

    @Test
    void databaseFailuresFailOpenToHeadersAndZhCnFallback() {
        var users = mock(UserRepository.class);
        var siteSettings = mock(SiteSettingsService.class);
        when(users.findByUsername("alice")).thenThrow(new IllegalStateException("db down"));
        when(siteSettings.current()).thenThrow(new IllegalStateException("db down"));
        SecurityContextHolder.getContext().setAuthentication(
                UsernamePasswordAuthenticationToken.authenticated("alice", null, List.of()));

        var resolver = new RequestLocaleResolver(users, siteSettings);

        var withHeader = new MockHttpServletRequest("GET", "/api/v1/books");
        withHeader.addHeader("Accept-Language", "en-US");
        assertThat(resolver.resolveLocale(withHeader)).isEqualTo(Locale.ENGLISH);

        var withoutHeaders = new MockHttpServletRequest("GET", "/api/v1/books");
        assertThat(resolver.resolveLocale(withoutHeaders)).isEqualTo(Locale.SIMPLIFIED_CHINESE);
    }

    @Test
    void humiteLocaleFilterSetsAttributeAndResetsLocaleContextHolderEvenOnFailure() throws Exception {
        var siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(siteSettings("zh-CN"));
        var filter = new HumiteLocaleFilter(new RequestLocaleResolver(null, siteSettings));

        var request = new MockHttpServletRequest("GET", "/api/v1/books");
        request.addHeader("X-Humite-Locale", "en");
        var response = new MockHttpServletResponse();

        assertThatThrownBy(() -> filter.doFilter(request, response, (req, res) -> {
            assertThat(req.getAttribute(RequestLocaleResolver.RESOLVED_LOCALE_ATTRIBUTE)).isEqualTo(Locale.ENGLISH);
            assertThat(HumiteLocaleFilter.activeLocale()).isEqualTo(Locale.ENGLISH);
            assertThat(LocaleContextHolder.getLocale()).isEqualTo(Locale.ENGLISH);
            throw new ServletException("boom");
        })).isInstanceOf(ServletException.class);

        assertThat(HumiteLocaleFilter.activeLocale()).isNull();
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    @Test
    void humiteLocaleFilterRestoresOuterLocaleContextAcrossNestedDispatches() throws Exception {
        var siteSettings = mock(SiteSettingsService.class);
        when(siteSettings.current()).thenReturn(siteSettings("zh-CN"));
        var filter = new HumiteLocaleFilter(new RequestLocaleResolver(null, siteSettings));

        var outerRequest = new MockHttpServletRequest("GET", "/api/v1/books");
        outerRequest.addHeader("X-Humite-Locale", "en");
        var outerResponse = new MockHttpServletResponse();

        filter.doFilter(outerRequest, outerResponse, (req, res) -> {
            assertThat(HumiteLocaleFilter.activeLocale()).isEqualTo(Locale.ENGLISH);
            assertThat(LocaleContextHolder.getLocale()).isEqualTo(Locale.ENGLISH);

            var innerRequest = new MockHttpServletRequest("GET", "/error");
            innerRequest.addHeader("Accept-Language", "zh-CN");
            var innerResponse = new MockHttpServletResponse();
            filter.doFilter(innerRequest, innerResponse, (innerReq, innerRes) -> {
                assertThat(HumiteLocaleFilter.activeLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);
                assertThat(LocaleContextHolder.getLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);
            });

            assertThat(HumiteLocaleFilter.activeLocale()).isEqualTo(Locale.ENGLISH);
            assertThat(LocaleContextHolder.getLocaleContext()).isNotNull();
            assertThat(LocaleContextHolder.getLocale()).isEqualTo(Locale.ENGLISH);

            var failingInnerRequest = new MockHttpServletRequest("GET", "/error");
            failingInnerRequest.addHeader("Accept-Language", "zh-TW");
            assertThatThrownBy(() -> filter.doFilter(failingInnerRequest, new MockHttpServletResponse(),
                    (innerReq, innerRes) -> {
                        throw new ServletException("inner boom");
                    })).isInstanceOf(ServletException.class);

            assertThat(HumiteLocaleFilter.activeLocale()).isEqualTo(Locale.ENGLISH);
            assertThat(LocaleContextHolder.getLocale()).isEqualTo(Locale.ENGLISH);
        });

        assertThat(HumiteLocaleFilter.activeLocale()).isNull();
        assertThat(LocaleContextHolder.getLocaleContext()).isNull();
    }

    private static Locale resolveWithAcceptLanguage(RequestLocaleResolver resolver, String acceptLanguage) {
        var request = new MockHttpServletRequest("GET", "/api/v1/books");
        request.addHeader("Accept-Language", acceptLanguage);
        return resolver.resolveLocale(request);
    }

    private static HumiteUser userWithLocale(String username, String preferredLanguage) {
        return new HumiteUser(
                UUID.randomUUID(), username, username, "hash",
                UserRole.MEMBER, UserStatus.ACTIVE, false, null, null, preferredLanguage);
    }

    private static SiteSettingsService.Settings siteSettings(String defaultLanguage) {
        return new SiteSettingsService.Settings(
                "Humite", "Tag", "Desc", "Keywords", "", false, true, "", "", "", "", defaultLanguage);
    }
}
