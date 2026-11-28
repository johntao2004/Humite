package com.elexvx.humite.auth;

import com.elexvx.humite.common.SecurityProblemWriter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Profile("api")
public class SessionLifetimeFilter extends OncePerRequestFilter {
    private final SessionLifecycleService service;
    private final SecurityProblemWriter problemWriter;

    public SessionLifetimeFilter(SessionLifecycleService service) {
        this(service, SecurityProblemWriter.defaults());
    }

    @Autowired
    public SessionLifetimeFilter(
            SessionLifecycleService service,
            ObjectProvider<SecurityProblemWriter> problemWriterProvider) {
        this(service, problemWriterProvider == null ? SecurityProblemWriter.defaults()
                : problemWriterProvider.getIfAvailable(SecurityProblemWriter::defaults));
    }

    public SessionLifetimeFilter(SessionLifecycleService service, SecurityProblemWriter problemWriter) {
        this.service = service;
        this.problemWriter = problemWriter == null ? SecurityProblemWriter.defaults() : problemWriter;
    }

    // API 过期时清除服务端身份；登录和 CSRF 入口仍放行以支持重新认证。
    // Expired API sessions clear server-side identity; login and CSRF endpoints remain reachable for reauthentication.
    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var session = request.getSession(false);
        if (session != null && request.getRequestURI().startsWith("/api/")
                && service.status(session).expiresAt() <= System.currentTimeMillis()) {
            session.invalidate();
            SecurityContextHolder.clearContext();
            if (request.getRequestURI().equals("/api/v1/auth/login")
                    || request.getRequestURI().equals("/api/v1/auth/csrf")
                    || request.getRequestURI().equals("/api/v1/auth/login/two-factor/cancel")) {
                chain.doFilter(request, response);
                return;
            }
            problemWriter.write(
                    response,
                    HttpStatus.UNAUTHORIZED,
                    "SESSION_EXPIRED",
                    "error.title.unauthorized",
                    "error.security.session_expired");
            return;
        }
        chain.doFilter(request, response);
    }
}
