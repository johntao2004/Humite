package com.elexvx.humite.auth;

import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.users.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

// 临时密码身份仅可进入恢复及改密相关白名单，其他 API 返回 428。
// Temporary-password identities are restricted to the recovery/password allowlist; other APIs return 428.
@Component
@Profile("api")
public class MustChangePasswordFilter extends OncePerRequestFilter {
    private final UserRepository users;
    private final SecurityProblemWriter problemWriter;

    public MustChangePasswordFilter(UserRepository users) {
        this(users, SecurityProblemWriter.defaults());
    }

    @Autowired
    public MustChangePasswordFilter(UserRepository users, ObjectProvider<SecurityProblemWriter> problemWriterProvider) {
        this(users, problemWriterProvider == null ? SecurityProblemWriter.defaults()
                : problemWriterProvider.getIfAvailable(SecurityProblemWriter::defaults));
    }

    public MustChangePasswordFilter(UserRepository users, SecurityProblemWriter problemWriter) {
        this.users = users;
        this.problemWriter = problemWriter == null ? SecurityProblemWriter.defaults() : problemWriter;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        String path = request.getRequestURI();
        if (!path.startsWith("/api/")) {
            chain.doFilter(request, response);
            return;
        }
        boolean passwordRoute = ("GET".equals(request.getMethod())
                && (path.equals("/api/v1/site-settings") || path.equals("/api/v1/auth/setup-status")))
                || ("PUT".equals(request.getMethod()) && path.equals("/api/v1/auth/preferences"))
                || path.equals("/api/v1/auth/session-status") || path.equals("/api/v1/auth/password-policy") || path.equals("/api/v1/auth/password") || path.equals("/api/v1/auth/session")
                || path.equals("/api/v1/auth/logout") || path.equals("/api/v1/auth/csrf")
                || path.equals("/api/v1/auth/recovery/options")
                || path.equals("/api/v1/auth/recovery/request") || path.equals("/api/v1/auth/recovery/verify")
                || path.equals("/api/v1/auth/recovery/reset") || path.equals("/api/v1/auth/recovery/two-factor/reset")
                || path.equals("/change-password") || path.startsWith("/assets/");
        if (!passwordRoute && authentication != null && authentication.isAuthenticated()
                && !(authentication instanceof AnonymousAuthenticationToken)) {
            var user = users.findByUsername(authentication.getName()).orElse(null);
            if (user != null && user.mustChangePassword()) {
                problemWriter.write(
                        response,
                        HttpStatus.PRECONDITION_REQUIRED,
                        "PASSWORD_CHANGE_REQUIRED",
                        "error.title.password_change_required",
                        "error.security.password_change_required");
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
