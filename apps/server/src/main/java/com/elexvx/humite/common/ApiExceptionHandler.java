package com.elexvx.humite.common;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.ConstraintViolationException;
import java.net.URI;
import java.sql.SQLException;
import java.util.Locale;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.TypeMismatchException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.validation.BindException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.HttpMediaTypeNotSupportedException;
import org.springframework.web.HttpRequestMethodNotSupportedException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.servlet.NoHandlerFoundException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

@RestControllerAdvice
// 业务异常与参数校验异常转为 ProblemDetail，保持响应中的可识别错误码。
// Maps business and validation exceptions to ProblemDetail responses with identifiable error codes.
public class ApiExceptionHandler {
    private static final Logger LOG = LoggerFactory.getLogger(ApiExceptionHandler.class);

    private final HumiteMessages messages;

    public ApiExceptionHandler() {
        this(HumiteMessages.defaultInstance());
    }

    @Autowired
    public ApiExceptionHandler(ObjectProvider<HumiteMessages> messagesProvider) {
        this(messagesProvider == null ? HumiteMessages.defaultInstance()
                : messagesProvider.getIfAvailable(HumiteMessages::defaultInstance));
    }

    ApiExceptionHandler(HumiteMessages messages) {
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    private ProblemDetail diagnostic(ProblemDetail problem) {
        var traceId = MDC.get("traceId");
        if (traceId != null) problem.setProperty("traceId", traceId);
        return problem;
    }

    @ExceptionHandler(ApiException.class)
    ProblemDetail apiException(ApiException exception, HttpServletRequest request) {
        String detail = exception.messageKey() != null
                ? messages.get(exception.messageKey(), exception.messageArgs())
                : exception.getMessage();
        var problem = ProblemDetail.forStatusAndDetail(exception.status(), detail);
        problem.setTitle(messages.get("error.title.request_failed"));
        problem.setType(URI.create("urn:humite:error:" + exception.code().toLowerCase(Locale.ROOT)));
        exception.properties().forEach(problem::setProperty);
        problem.setProperty("code", exception.code());
        if (exception.status().is5xxServerError()) LOG.error("API failure code={}", exception.code(), exception);
        else LOG.info("Request rejected status={} code={} method={} path={}", exception.status().value(), exception.code(), request.getMethod(), request.getRequestURI());
        return diagnostic(problem);
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, ConstraintViolationException.class,
        TypeMismatchException.class, HttpMessageNotReadableException.class, BindException.class})
    ProblemDetail validation(Exception exception, HttpServletRequest request) {
        LOG.warn("Request validation failed code=VALIDATION_FAILED method={} path={} exception={}", request.getMethod(), request.getRequestURI(), exception.getClass().getSimpleName());
        var problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, messages.get("error.validation_failed"));
        problem.setTitle(messages.get("error.title.validation_failed"));
        problem.setType(URI.create("urn:humite:error:validation_failed"));
        problem.setProperty("code", "VALIDATION_FAILED");
        return diagnostic(problem);
    }

    @ExceptionHandler(Exception.class)
    ProblemDetail unexpected(Exception exception, HttpServletRequest request) {
        for (Throwable cause = exception; cause != null; cause = cause.getCause()) {
            if (cause instanceof SQLException sql) {
                if ("HU001".equals(sql.getSQLState())) {
                    return apiException(ApiException.localizedConflict("LIST_TITLE_EXISTS",
                            "error.list_title_exists"), request);
                }
                if ("HU002".equals(sql.getSQLState())) {
                    return apiException(ApiException.localizedConflict("LIST_TITLE_EXISTS",
                            "error.collection_title_exists"), request);
                }
            }
        }
        if (exception instanceof AccessDeniedException || exception instanceof AuthenticationException) {
            var status = exception instanceof AuthenticationException ? HttpStatus.UNAUTHORIZED : HttpStatus.FORBIDDEN;
            var detailKey = status == HttpStatus.UNAUTHORIZED ? "error.auth_required_or_expired" : "error.access_denied_permission";
            var titleKey = status == HttpStatus.UNAUTHORIZED ? "error.title.unauthorized" : "error.title.forbidden";
            var problem = ProblemDetail.forStatusAndDetail(status, messages.get(detailKey));
            problem.setTitle(messages.get(titleKey));
            problem.setType(URI.create("urn:humite:error:http_" + status.value()));
            problem.setProperty("code", "HTTP_" + status.value());
            return diagnostic(problem);
        }
        // Framework 4xx responses must retain their actual HTTP status.
        if (exception instanceof ErrorResponse response && response.getStatusCode().is4xxClientError()) {
            var problem = response.getBody();
            int statusCode = response.getStatusCode().value();
            problem.setTitle(localizedHttpTitle(statusCode));
            problem.setDetail(localizedHttpDetail(exception, statusCode));
            problem.setProperty("code", "HTTP_" + statusCode);
            return diagnostic(problem);
        }
        LOG.error("Unhandled request failure method={} path={}", request.getMethod(), request.getRequestURI(), exception);
        var status = exception instanceof ErrorResponse response ? response.getStatusCode() : HttpStatus.INTERNAL_SERVER_ERROR;
        var problem = ProblemDetail.forStatusAndDetail(status, messages.get("error.internal_server_error"));
        problem.setTitle(messages.get("error.title.internal_error"));
        problem.setType(URI.create("urn:humite:error:internal_error"));
        problem.setProperty("code", status.value() == 500 ? "INTERNAL_ERROR" : "HTTP_" + status.value());
        return diagnostic(problem);
    }

    private String localizedHttpTitle(int statusCode) {
        return switch (statusCode) {
            case 400 -> messages.get("error.http.title.400");
            case 404 -> messages.get("error.http.title.404");
            case 405 -> messages.get("error.http.title.405");
            case 413 -> messages.get("error.http.title.413");
            case 415 -> messages.get("error.http.title.415");
            default -> messages.get("error.http.title.4xx");
        };
    }

    private String localizedHttpDetail(Exception exception, int statusCode) {
        if (exception instanceof MissingServletRequestParameterException missingParam) {
            return messages.get("error.http.missing_parameter", missingParam.getParameterName());
        }
        if (exception instanceof MissingRequestHeaderException missingHeader) {
            return messages.get("error.http.missing_header", missingHeader.getHeaderName());
        }
        if (exception instanceof HttpRequestMethodNotSupportedException methodNotSupported) {
            return messages.get("error.http.method_not_supported", methodNotSupported.getMethod());
        }
        if (exception instanceof HttpMediaTypeNotSupportedException mediaNotSupported) {
            var contentType = mediaNotSupported.getContentType();
            return contentType != null
                    ? messages.get("error.http.media_type_not_supported", contentType.toString())
                    : messages.get("error.http.detail.415");
        }
        if (exception instanceof NoResourceFoundException || exception instanceof NoHandlerFoundException) {
            return messages.get("error.http.detail.404");
        }
        if (exception instanceof MaxUploadSizeExceededException) {
            return messages.get("error.http.detail.413");
        }
        return switch (statusCode) {
            case 400 -> messages.get("error.http.detail.400");
            case 404 -> messages.get("error.http.detail.404");
            case 405 -> messages.get("error.http.detail.405");
            case 413 -> messages.get("error.http.detail.413");
            case 415 -> messages.get("error.http.detail.415");
            default -> messages.get("error.http.detail.4xx");
        };
    }
}
