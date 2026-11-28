package com.elexvx.humite.common;

import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Locale;
import org.slf4j.MDC;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

// 安全过滤器与异常处理器共用的 UTF-8 ProblemDetail 响应输出器。
// Shared UTF-8 RFC 9457 ProblemDetail response writer for security filters and handlers.
@Component
@Profile("api")
public class SecurityProblemWriter {
    private static volatile SecurityProblemWriter defaultInstance;

    private final HumiteMessages messages;
    private final ObjectMapper json;

    @Autowired
    public SecurityProblemWriter(
            ObjectProvider<HumiteMessages> messagesProvider,
            ObjectProvider<ObjectMapper> jsonProvider) {
        this(
                messagesProvider == null ? HumiteMessages.defaultInstance()
                        : messagesProvider.getIfAvailable(HumiteMessages::defaultInstance),
                jsonProvider == null ? new ObjectMapper()
                        : jsonProvider.getIfAvailable(ObjectMapper::new));
    }

    public SecurityProblemWriter(HumiteMessages messages, ObjectMapper json) {
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
        this.json = json == null ? new ObjectMapper() : json;
    }

    public static SecurityProblemWriter defaults() {
        SecurityProblemWriter current = defaultInstance;
        if (current == null) {
            synchronized (SecurityProblemWriter.class) {
                current = defaultInstance;
                if (current == null) {
                    current = new SecurityProblemWriter(HumiteMessages.defaultInstance(), new ObjectMapper());
                    defaultInstance = current;
                }
            }
        }
        return current;
    }

    public void write(
            HttpServletResponse response,
            HttpStatus status,
            String code,
            String titleKey,
            String detailKey,
            Object... args) throws IOException {
        response.setStatus(status.value());
        response.setCharacterEncoding(StandardCharsets.UTF_8.name());
        response.setContentType("application/problem+json");
        var body = new LinkedHashMap<String, Object>();
        body.put("type", "urn:humite:error:" + code.toLowerCase(Locale.ROOT));
        body.put("title", messages.get(titleKey));
        body.put("status", status.value());
        body.put("detail", messages.get(detailKey, args));
        body.put("code", code);
        String traceId = MDC.get("traceId");
        if (traceId != null && !traceId.isBlank()) {
            body.put("traceId", traceId);
        }
        response.getWriter().write(json.writeValueAsString(body));
    }
}
