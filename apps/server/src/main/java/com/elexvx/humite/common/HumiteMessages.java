package com.elexvx.humite.common;

import java.util.Locale;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

// 统一的消息查找入口，避免回退到 JVM 默认语言或 MockServletRequest 默认英文。
// Unified message lookup helper avoiding JVM default locale and MockHttpServletRequest English defaults.
@Component
public class HumiteMessages {
    private static volatile HumiteMessages defaultInstance;

    private final MessageSource messageSource;

    @Autowired
    public HumiteMessages(MessageSource messageSource) {
        this.messageSource = messageSource;
    }

    public static HumiteMessages defaultInstance() {
        HumiteMessages current = defaultInstance;
        if (current == null) {
            synchronized (HumiteMessages.class) {
                current = defaultInstance;
                if (current == null) {
                    current = new HumiteMessages(I18nConfig.createMessageSource());
                    defaultInstance = current;
                }
            }
        }
        return current;
    }

    public String get(String code, Object... args) {
        return get(currentLocale(), code, args);
    }

    public String get(Locale locale, String code, Object... args) {
        Locale target = normalizeSupportedLocale(locale);
        return messageSource.getMessage(code, args, code, target);
    }

    public Locale currentLocale() {
        Locale filterLocale = HumiteLocaleFilter.activeLocale();
        if (filterLocale != null) {
            return normalizeSupportedLocale(filterLocale);
        }
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            try {
                if (attrs.getAttribute(RequestLocaleResolver.RESOLVED_LOCALE_ATTRIBUTE,
                        RequestAttributes.SCOPE_REQUEST) instanceof Locale resolved) {
                    return normalizeSupportedLocale(resolved);
                }
                var request = attrs.getRequest();
                if (request != null) {
                    Locale fromHeaders = RequestLocaleResolver.resolveFromHeaders(request);
                    if (fromHeaders != null) {
                        return fromHeaders;
                    }
                    return RequestLocaleResolver.ZH_CN;
                }
            } catch (IllegalStateException ignored) {
                // Request already completed or container RequestFacade recycled; fall through to LocaleContextHolder.
            }
        }
        LocaleContext context = LocaleContextHolder.getLocaleContext();
        if (context != null) {
            try {
                Locale contextLocale = context.getLocale();
                if (contextLocale != null) {
                    return normalizeSupportedLocale(contextLocale);
                }
            } catch (IllegalStateException ignored) {
                // Lazy LocaleContext backed by recycled request; fall back to ZH_CN.
            }
        }
        return RequestLocaleResolver.ZH_CN;
    }

    private static Locale normalizeSupportedLocale(Locale locale) {
        if (locale == null) {
            return RequestLocaleResolver.ZH_CN;
        }
        if (RequestLocaleResolver.EN.getLanguage().equalsIgnoreCase(locale.getLanguage())) {
            return RequestLocaleResolver.EN;
        }
        return RequestLocaleResolver.ZH_CN;
    }
}
