package com.elexvx.humite.auth;

import com.elexvx.humite.common.SecurityProblemWriter;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserStatus;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.Collections;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/** Re-read the current role on every API request; a historical session never preserves revoked authority. */
public class RolePermissionFilter extends OncePerRequestFilter {
    private final UserRepository users;
    private final RolePermissionService permissions;
    private final SecurityProblemWriter problemWriter;

    public RolePermissionFilter(UserRepository users, RolePermissionService permissions) {
        this(users, permissions, SecurityProblemWriter.defaults());
    }

    public RolePermissionFilter(
            UserRepository users,
            RolePermissionService permissions,
            SecurityProblemWriter problemWriter) {
        this.users = users;
        this.permissions = permissions;
        this.problemWriter = problemWriter == null ? SecurityProblemWriter.defaults() : problemWriter;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (!request.getRequestURI().startsWith("/api/v1/")) {
            chain.doFilter(request, response);
            return;
        }
        var required = ApiPermissionPolicy.required(
                request.getMethod(),
                request.getRequestURI(),
                request.getQueryString());
        if (authentication == null
                || authentication instanceof AnonymousAuthenticationToken
                || !authentication.isAuthenticated()) {
            if (!required.isEmpty() && Collections.disjoint(required, permissions.snapshot(null).grants())) {
                problemWriter.write(
                        response,
                        HttpStatus.UNAUTHORIZED,
                        "AUTH_REQUIRED",
                        "error.title.unauthorized",
                        "error.security.auth_required");
                return;
            }
            chain.doFilter(request, response);
            return;
        }
        var user = users.findByUsername(authentication.getName()).orElse(null);
        if (user == null || user.status() != UserStatus.ACTIVE) {
            SecurityContextHolder.clearContext();
            var session = request.getSession(false);
            if (session != null) {
                session.invalidate();
            }
            problemWriter.write(
                    response,
                    HttpStatus.UNAUTHORIZED,
                    "AUTH_REQUIRED",
                    "error.title.unauthorized",
                    "error.security.relogin_required");
            return;
        }
        var current = UsernamePasswordAuthenticationToken.authenticated(
                authentication.getPrincipal(),
                null,
                List.of(new SimpleGrantedAuthority("ROLE_" + user.role().name())));
        current.setDetails(authentication.getDetails());
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(current);
        SecurityContextHolder.setContext(context);
        if (!required.isEmpty() && Collections.disjoint(required, permissions.snapshot(current).grants())) {
            problemWriter.write(
                    response,
                    HttpStatus.FORBIDDEN,
                    "PERMISSION_DENIED",
                    "error.title.forbidden",
                    "error.security.permission_denied");
            return;
        }
        chain.doFilter(request, response);
    }
}
