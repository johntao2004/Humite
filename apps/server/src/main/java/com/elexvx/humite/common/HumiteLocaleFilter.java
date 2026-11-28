package com.elexvx.humite.common;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Locale;
import org.springframework.context.annotation.Profile;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

// 在安全上下文加载后解析请求语言并绑定到 LocaleContextHolder，请求结束后清理上下文。
// Resolves request locale after SecurityContext loads, binds LocaleContextHolder, and resets it in finally.
@Component
@Profile("api")
public class HumiteLocaleFilter extends OncePerRequestFilter {
    private static final ThreadLocal<Locale> ACTIVE_LOCALE = new ThreadLocal<>();

    private final RequestLocaleResolver resolver;

    public HumiteLocaleFilter(RequestLocaleResolver resolver) {
        this.resolver = resolver;
    }

    public static Locale activeLocale() {
        return ACTIVE_LOCALE.get();
    }

    public static Locale bindLocale(Locale locale) {
        Locale previous = ACTIVE_LOCALE.get();
        if (locale != null) {
            ACTIVE_LOCALE.set(locale);
        } else {
            ACTIVE_LOCALE.remove();
        }
        return previous;
    }

    public static void restoreLocale(Locale previous) {
        if (previous != null) {
            ACTIVE_LOCALE.set(previous);
        } else {
            ACTIVE_LOCALE.remove();
        }
    }

    @Override
    protected boolean shouldNotFilterAsyncDispatch() {
        return false;
    }

    @Override
    protected boolean shouldNotFilterErrorDispatch() {
        return false;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        Locale resolved = resolver.resolveLocale(request);
        Locale previous = bindLocale(resolved);
        LocaleContext previousContext = LocaleContextHolder.getLocaleContext();
        request.setAttribute(RequestLocaleResolver.RESOLVED_LOCALE_ATTRIBUTE, resolved);
        LocaleContextHolder.setLocale(resolved);
        try {
            chain.doFilter(request, response);
        } finally {
            restoreLocale(previous);
            if (previousContext != null) {
                LocaleContextHolder.setLocaleContext(previousContext);
            } else {
                LocaleContextHolder.resetLocaleContext();
            }
        }
    }
}
