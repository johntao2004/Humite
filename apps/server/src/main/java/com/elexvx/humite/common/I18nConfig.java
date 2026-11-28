package com.elexvx.humite.common;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.MessageSource;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.support.ReloadableResourceBundleMessageSource;
import org.springframework.web.servlet.LocaleResolver;

// 注册 UTF-8 MessageSource 与服务端请求语言解析器；在 api 与 worker 配置中均生效。
// Registers UTF-8 MessageSource and servlet LocaleResolver; active in both api and worker profiles.
@Configuration
public class I18nConfig {
    static MessageSource createMessageSource() {
        ReloadableResourceBundleMessageSource source = new ReloadableResourceBundleMessageSource();
        source.setBasenames("classpath:messages");
        source.setDefaultEncoding(StandardCharsets.UTF_8.name());
        source.setFallbackToSystemLocale(false);
        source.setDefaultLocale(RequestLocaleResolver.ZH_CN);
        return source;
    }

    @Bean
    MessageSource messageSource() {
        return createMessageSource();
    }

    @Bean("localeResolver")
    @ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
    LocaleResolver localeResolver(RequestLocaleResolver resolver) {
        return new LocaleResolver() {
            @Override
            public Locale resolveLocale(HttpServletRequest request) {
                return resolver.resolveLocale(request);
            }

            @Override
            public void setLocale(HttpServletRequest request, HttpServletResponse response, Locale locale) {
                throw new UnsupportedOperationException("Locale cannot be mutated via LocaleResolver.");
            }
        };
    }
}
