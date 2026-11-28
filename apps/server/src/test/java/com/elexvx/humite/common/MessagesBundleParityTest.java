package com.elexvx.humite.common;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Locale;
import java.util.Properties;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;

class MessagesBundleParityTest {
    private static final Pattern PLACEHOLDER = Pattern.compile("\\{(\\d+)(?:,[^}]*)?}");

    @Test
    void bundlesHaveIdenticalKeysNonBlankValuesAndMatchingPlaceholders() throws Exception {
        Properties zhDefault = load("messages.properties");
        Properties en = load("messages_en.properties");

        assertThat(zhDefault.stringPropertyNames()).isNotEmpty();
        assertThat(en.stringPropertyNames()).containsExactlyInAnyOrderElementsOf(zhDefault.stringPropertyNames());

        for (String key : zhDefault.stringPropertyNames()) {
            String zhValue = zhDefault.getProperty(key);
            String enValue = en.getProperty(key);

            assertThat(zhValue).as("messages.properties key=%s", key).isNotBlank();
            assertThat(enValue).as("messages_en.properties key=%s", key).isNotBlank();
            assertThat(placeholders(enValue))
                    .as("Placeholder indices must match for key=%s", key)
                    .isEqualTo(placeholders(zhValue));
        }
    }

    @Test
    void humiteMessagesResolvesChineseAndEnglishRegardlessOfJvmDefaultLocale() {
        Locale previous = Locale.getDefault();
        Locale.setDefault(Locale.FRANCE);
        try {
            var messages = HumiteMessages.defaultInstance();
            assertThat(messages.get(Locale.SIMPLIFIED_CHINESE, "error.title.request_failed")).isEqualTo("请求无法完成");
            assertThat(messages.get(Locale.ENGLISH, "error.title.request_failed")).isEqualTo("Request could not be completed");
            assertThat(messages.get((Locale) null, "error.security.session_expired")).isEqualTo("会话已过期，请重新登录。");
            assertThat(messages.get(Locale.FRENCH, "error.security.session_expired")).isEqualTo("会话已过期，请重新登录。");
        } finally {
            Locale.setDefault(previous);
        }
    }

    private static Properties load(String filename) throws Exception {
        var props = new Properties();
        try (var reader = new InputStreamReader(new ClassPathResource(filename).getInputStream(), StandardCharsets.UTF_8)) {
            props.load(reader);
        }
        return props;
    }

    private static Set<String> placeholders(String message) {
        Set<String> indices = new HashSet<>();
        Matcher matcher = PLACEHOLDER.matcher(message);
        while (matcher.find()) {
            indices.add(matcher.group(1));
        }
        return indices;
    }
}
