package com.elexvx.humite.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Locale;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationContext;
import org.springframework.context.MessageSource;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.web.servlet.LocaleResolver;

@SpringJUnitConfig({I18nConfig.class, HumiteMessages.class, RequestLocaleResolver.class})
@ActiveProfiles("worker")
@TestPropertySource(properties = "spring.main.web-application-type=none")
class WorkerI18nSmokeTest {
    @Autowired
    ApplicationContext context;
    @Autowired
    MessageSource messageSource;
    @Autowired
    HumiteMessages messages;

    @Test
    void i18nBeansLoadInWorkerProfileWithoutServletLocaleResolver() {
        assertThat(messageSource.getMessage("error.title.request_failed", null, Locale.SIMPLIFIED_CHINESE))
                .isEqualTo("请求无法完成");
        assertThat(messages.get(Locale.ENGLISH, "error.title.request_failed"))
                .isEqualTo("Request could not be completed");
        assertThat(context.getBeansOfType(LocaleResolver.class)).isEmpty();
    }
}
