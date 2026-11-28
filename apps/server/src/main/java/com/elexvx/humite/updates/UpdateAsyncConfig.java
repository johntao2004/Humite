package com.elexvx.humite.updates;

import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import java.util.Locale;
import java.util.concurrent.Executor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.scheduling.concurrent.ThreadPoolTaskExecutor;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Dedicated single-worker executor for asynchronous in-app system upgrade tasks.
 */
@Configuration
public class UpdateAsyncConfig {
    @Bean("systemUpgradeExecutor")
    Executor systemUpgradeExecutor() {
        var executor = new ThreadPoolTaskExecutor();
        executor.setCorePoolSize(1);
        executor.setMaxPoolSize(1);
        executor.setQueueCapacity(8);
        executor.setThreadNamePrefix("system-upgrade-");
        executor.setWaitForTasksToCompleteOnShutdown(false);
        executor.setTaskDecorator(runnable -> {
            Locale capturedLocale = captureSubmissionLocale();
            return () -> {
                LocaleContext previousLocaleContext = LocaleContextHolder.getLocaleContext();
                Locale previousActiveLocale = HumiteLocaleFilter.activeLocale();
                RequestAttributes previousRequestAttributes = RequestContextHolder.getRequestAttributes();
                try {
                    RequestContextHolder.resetRequestAttributes();
                    if (capturedLocale != null) {
                        HumiteLocaleFilter.bindLocale(capturedLocale);
                        LocaleContextHolder.setLocale(capturedLocale);
                    } else {
                        HumiteLocaleFilter.bindLocale(null);
                        LocaleContextHolder.resetLocaleContext();
                    }
                    runnable.run();
                } finally {
                    if (previousRequestAttributes != null) {
                        RequestContextHolder.setRequestAttributes(previousRequestAttributes);
                    } else {
                        RequestContextHolder.resetRequestAttributes();
                    }
                    HumiteLocaleFilter.restoreLocale(previousActiveLocale);
                    if (previousLocaleContext != null) {
                        LocaleContextHolder.setLocaleContext(previousLocaleContext);
                    } else {
                        LocaleContextHolder.resetLocaleContext();
                    }
                }
            };
        });
        executor.initialize();
        return executor;
    }

    private static Locale captureSubmissionLocale() {
        Locale filterLocale = HumiteLocaleFilter.activeLocale();
        if (filterLocale != null) {
            return normalizeSupportedLocale(filterLocale);
        }
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes) {
            return HumiteMessages.defaultInstance().currentLocale();
        }
        LocaleContext context = LocaleContextHolder.getLocaleContext();
        if (context != null) {
            try {
                Locale contextLocale = context.getLocale();
                if (contextLocale != null) {
                    return normalizeSupportedLocale(contextLocale);
                }
            } catch (IllegalStateException ignored) {
                return null;
            }
        }
        return null;
    }

    private static Locale normalizeSupportedLocale(Locale locale) {
        if (locale == null) {
            return null;
        }
        if (RequestLocaleResolver.EN.getLanguage().equalsIgnoreCase(locale.getLanguage())) {
            return RequestLocaleResolver.EN;
        }
        return RequestLocaleResolver.ZH_CN;
    }
}
