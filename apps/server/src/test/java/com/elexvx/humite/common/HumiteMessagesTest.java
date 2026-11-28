package com.elexvx.humite.common;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.http.HttpServletRequest;
import java.lang.reflect.Proxy;
import java.util.Locale;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

class HumiteMessagesTest {
    @AfterEach
    void cleanup() {
        HumiteLocaleFilter.restoreLocale(null);
        RequestContextHolder.resetRequestAttributes();
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void recycledRequestAttributesFallThroughToLocaleContextAndZhCnWhilePreservingFilterPrecedence() {
        HttpServletRequest recycledRequest = (HttpServletRequest) Proxy.newProxyInstance(
                HttpServletRequest.class.getClassLoader(),
                new Class<?>[] {HttpServletRequest.class},
                (proxy, method, args) -> {
                    throw new IllegalStateException(
                            "The request object has been recycled and is no longer associated with this facade");
                });
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(recycledRequest));

        LocaleContextHolder.resetLocaleContext();
        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);

        LocaleContextHolder.setLocale(Locale.ENGLISH);
        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.ENGLISH);

        Locale previous = HumiteLocaleFilter.bindLocale(Locale.SIMPLIFIED_CHINESE);
        try {
            assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);
        } finally {
            HumiteLocaleFilter.restoreLocale(previous);
        }
        assertThat(HumiteLocaleFilter.activeLocale()).isNull();
        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.ENGLISH);

        LocaleContextHolder.setLocaleContext(() -> {
            throw new IllegalStateException(
                    "The request object has been recycled and is no longer associated with this facade");
        });
        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);
    }

    @Test
    void completedServletRequestAttributesFallThroughToLocaleContext() {
        var request = new MockHttpServletRequest("GET", "/api/v1/books");
        request.setAttribute(RequestLocaleResolver.RESOLVED_LOCALE_ATTRIBUTE, Locale.SIMPLIFIED_CHINESE);
        var attrs = new ServletRequestAttributes(request);
        attrs.requestCompleted();
        RequestContextHolder.setRequestAttributes(attrs);
        LocaleContextHolder.setLocale(Locale.ENGLISH);

        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.ENGLISH);
    }

    @Test
    void activeMockRequestWithoutHeadersPreservesM1ZhCnDefaultOverLocaleContext() {
        var request = new MockHttpServletRequest("GET", "/api/v1/books");
        assertThat(request.getLocale()).isEqualTo(Locale.ENGLISH);
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(request));
        LocaleContextHolder.setLocale(Locale.ENGLISH);

        assertThat(HumiteMessages.defaultInstance().currentLocale()).isEqualTo(Locale.SIMPLIFIED_CHINESE);
    }
}
