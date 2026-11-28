package com.elexvx.humite.common;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.http.HttpStatus;

// 携带 HTTP 状态与稳定业务错误码，由统一异常处理器转换为响应。
// Carries HTTP status and stable business codes for the shared response exception handler.
public final class ApiException extends RuntimeException {
    private final HttpStatus status;
    private final String code;
    private final String messageKey;
    private final Object[] messageArgs;
    private final Map<String, Object> properties;

    public ApiException(HttpStatus status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
        this.messageKey = null;
        this.messageArgs = new Object[0];
        this.properties = Map.of();
    }

    private ApiException(HttpStatus status, String code, String messageKey, Object[] messageArgs) {
        this(status, code, Map.of(), messageKey, messageArgs);
    }

    private ApiException(
            HttpStatus status,
            String code,
            Map<String, Object> properties,
            String messageKey,
            Object[] messageArgs) {
        super(HumiteMessages.defaultInstance().get(messageKey, messageArgs));
        this.status = status;
        this.code = code;
        this.messageKey = messageKey;
        this.messageArgs = messageArgs == null ? new Object[0] : messageArgs.clone();
        this.properties = properties == null || properties.isEmpty()
                ? Map.of()
                : Collections.unmodifiableMap(new LinkedHashMap<>(properties));
    }

    public HttpStatus status() { return status; }
    public String code() { return code; }
    public String messageKey() { return messageKey; }
    public Object[] messageArgs() { return messageArgs.clone(); }
    public Map<String, Object> properties() { return properties; }

    public static ApiException conflict(String code, String message) {
        return new ApiException(HttpStatus.CONFLICT, code, message);
    }

    public static ApiException badRequest(String code, String message) {
        return new ApiException(HttpStatus.BAD_REQUEST, code, message);
    }

    public static ApiException notFound(String code, String message) {
        return new ApiException(HttpStatus.NOT_FOUND, code, message);
    }

    public static ApiException forbidden(String code, String message) {
        return new ApiException(HttpStatus.FORBIDDEN, code, message);
    }

    public static ApiException localized(HttpStatus status, String code, String messageKey, Object... args) {
        return new ApiException(status, code, messageKey, args);
    }

    public static ApiException localizedConflict(String code, String messageKey, Object... args) {
        return new ApiException(HttpStatus.CONFLICT, code, messageKey, args);
    }

    public static ApiException localizedConflictWithProperties(
            String code,
            Map<String, Object> properties,
            String messageKey,
            Object... args) {
        return new ApiException(HttpStatus.CONFLICT, code, properties, messageKey, args);
    }

    public static ApiException localizedBadRequest(String code, String messageKey, Object... args) {
        return new ApiException(HttpStatus.BAD_REQUEST, code, messageKey, args);
    }

    public static ApiException localizedNotFound(String code, String messageKey, Object... args) {
        return new ApiException(HttpStatus.NOT_FOUND, code, messageKey, args);
    }

    public static ApiException localizedForbidden(String code, String messageKey, Object... args) {
        return new ApiException(HttpStatus.FORBIDDEN, code, messageKey, args);
    }
}
