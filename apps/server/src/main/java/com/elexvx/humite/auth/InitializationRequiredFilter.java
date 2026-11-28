package com.elexvx.humite.auth;

import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.users.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

/** Denies every API operation until the first owner has been created. */
public final class InitializationRequiredFilter extends OncePerRequestFilter {
    private final UserRepository users;
    private final SecurityProblemWriter problemWriter;

    public InitializationRequiredFilter(UserRepository users) {
        this(users, SecurityProblemWriter.defaults());
    }

    public InitializationRequiredFilter(UserRepository users, SecurityProblemWriter problemWriter) {
        this.users = users;
        this.problemWriter = problemWriter == null ? SecurityProblemWriter.defaults() : problemWriter;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (!path.startsWith("/api/v1/")) return true;
        return path.equals("/api/v1/auth/setup")
                || path.equals("/api/v1/auth/setup-status")
                || path.equals("/api/v1/auth/csrf")
                || path.equals("/api/v1/auth/password-policy");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        try {
            if (users.count() == 0) {
                problemWriter.write(
                        response,
                        HttpStatus.SERVICE_UNAVAILABLE,
                        "SETUP_REQUIRED",
                        "error.title.service_unavailable",
                        "error.security.setup_required");
                return;
            }
        } catch (RuntimeException unavailable) {
            // Fail closed when the initialization state cannot be read.
            problemWriter.write(
                    response,
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "SETUP_STATUS_UNAVAILABLE",
                    "error.title.service_unavailable",
                    "error.security.setup_status_unavailable");
            return;
        }
        chain.doFilter(request, response);
    }
}
