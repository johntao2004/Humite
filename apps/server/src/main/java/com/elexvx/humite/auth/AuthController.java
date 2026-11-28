package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import com.elexvx.humite.users.UserStatus;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.io.Serializable;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.Principal;
import java.time.Clock;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Profile;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.AnonymousAuthenticationToken;
import org.springframework.security.authentication.AuthenticationManager;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.authentication.logout.SecurityContextLogoutHandler;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.session.FindByIndexNameSessionRepository;
import org.springframework.session.Session;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/auth")
public class AuthController {
    private static final String TEMPORARY_CREDENTIAL = AuthController.class.getName() + ".temporaryCredential";
    private static final String PENDING_TWO_FACTOR_LOGIN = AuthController.class.getName() + ".pendingTwoFactorLogin";
    private static final long PENDING_TWO_FACTOR_TTL_MILLIS = 600_000L;
    private static final int MAX_PENDING_CHALLENGES = 8192;

    private final UserRepository users;
    private final PasswordEncoder passwords;
    private final AuthenticationManager authenticationManager;
    private final HttpSessionSecurityContextRepository contextRepository;
    private final LoginRateLimiter rateLimiter;
    private final AuditService audit;
    private final com.elexvx.humite.auth.PasswordPolicyService passwordPolicy;
    private final FindByIndexNameSessionRepository<? extends Session> sessionRepository;
    private final String forwardHeadersStrategy;
    private final TwoFactorService twoFactor;
    private final Clock clock;
    private final ConcurrentHashMap<UUID, PendingChallengeState> pendingChallenges = new ConcurrentHashMap<>();

    public AuthController(UserRepository users, PasswordEncoder passwords, AuthenticationManager authenticationManager,
                          HttpSessionSecurityContextRepository contextRepository, LoginRateLimiter rateLimiter,
                          AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy) {
        this(users, passwords, authenticationManager, contextRepository, rateLimiter, audit, passwordPolicy,
                (FindByIndexNameSessionRepository<? extends Session>) null, "none", null, Clock.systemUTC());
    }

    @Autowired
    public AuthController(UserRepository users, PasswordEncoder passwords, AuthenticationManager authenticationManager,
                          HttpSessionSecurityContextRepository contextRepository, LoginRateLimiter rateLimiter,
                          AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
                          ObjectProvider<FindByIndexNameSessionRepository<? extends Session>> sessionRepository,
                          @Value("${server.forward-headers-strategy:none}") String forwardHeadersStrategy,
                          ObjectProvider<TwoFactorService> twoFactorProvider) {
        this(users, passwords, authenticationManager, contextRepository, rateLimiter, audit, passwordPolicy,
                sessionRepository == null ? null : sessionRepository.getIfAvailable(), forwardHeadersStrategy,
                twoFactorProvider == null ? null : twoFactorProvider.getIfAvailable(), Clock.systemUTC());
    }

    AuthController(UserRepository users, PasswordEncoder passwords, AuthenticationManager authenticationManager,
                   HttpSessionSecurityContextRepository contextRepository, LoginRateLimiter rateLimiter,
                   AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
                   FindByIndexNameSessionRepository<? extends Session> sessionRepository,
                   String forwardHeadersStrategy) {
        this(users, passwords, authenticationManager, contextRepository, rateLimiter, audit, passwordPolicy,
                sessionRepository, forwardHeadersStrategy, null, Clock.systemUTC());
    }

    AuthController(UserRepository users, PasswordEncoder passwords, AuthenticationManager authenticationManager,
                   HttpSessionSecurityContextRepository contextRepository, LoginRateLimiter rateLimiter,
                   AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
                   FindByIndexNameSessionRepository<? extends Session> sessionRepository,
                   String forwardHeadersStrategy,
                   TwoFactorService twoFactor,
                   Clock clock) {
        this.users = users;
        this.passwords = passwords;
        this.authenticationManager = authenticationManager;
        this.contextRepository = contextRepository;
        this.rateLimiter = rateLimiter;
        this.audit = audit;
        this.passwordPolicy = passwordPolicy;
        this.sessionRepository = sessionRepository;
        this.forwardHeadersStrategy = forwardHeadersStrategy == null ? "none" : forwardHeadersStrategy;
        this.twoFactor = twoFactor;
        this.clock = clock == null ? Clock.systemUTC() : clock;
    }

    @GetMapping("/csrf")
    CsrfResponse csrf(CsrfToken token) {
        return new CsrfResponse(token.getToken(), token.getHeaderName());
    }

    @GetMapping("/setup-status")
    SetupStatus setupStatus() {
        return new SetupStatus(users.count() > 0);
    }

    // 初始化同时受来源地址和数据库首次创建锁约束，不能只依赖 setup-status 页面检查。
    // Setup relies on both the remote address and database first-owner lock, not only the setup-status UI check.
    @PostMapping("/setup")
    SessionUser setup(@Valid @RequestBody SetupRequest input, HttpServletRequest request, HttpServletResponse response) {
        if (!isTrustedSetupAddress(request.getRemoteAddr())
                || ("none".equalsIgnoreCase(forwardHeadersStrategy) && hasUnexpectedForwardingHeaders(request))) {
            throw ApiException.localizedForbidden("SETUP_NETWORK_FORBIDDEN", "error.auth.setup_network_forbidden");
        }
        passwordPolicy.validate(input.password());
        var created = users.createOwnerIfEmpty(input.username(), input.displayName(), passwords.encode(input.password()))
                .orElseThrow(() -> ApiException.localizedConflict("ALREADY_INITIALIZED", "error.auth.already_initialized"));
        var authentication = authenticationManager.authenticate(UsernamePasswordAuthenticationToken.unauthenticated(created.username(), input.password()));
        saveAuthentication(authentication, request, response);
        audit.record(created.id(), "OWNER_INITIALIZED", "USER", created.id().toString(), null, null, null, null,
                "SUCCEEDED", "{}");
        return SessionUser.from(created);
    }

    @PostMapping("/login")
    Object login(@Valid @RequestBody LoginRequest input, HttpServletRequest request, HttpServletResponse response) {
        String key = request.getRemoteAddr() + ":" + input.username().toLowerCase(Locale.ROOT);
        rateLimiter.check(key);
        try {
            var beforeLogin = users.findByUsername(input.username()).orElse(null);
            var authentication = authenticationManager.authenticate(UsernamePasswordAuthenticationToken.unauthenticated(input.username(), input.password()));
            var user = users.findByUsername(authentication.getName()).orElse(null);
            // 只有认证前后的凭据一致，才能为新会话记录已验证的临时密码。
            if (beforeLogin == null || user == null || user.status() != UserStatus.ACTIVE
                    || !beforeLogin.id().equals(user.id()) || !beforeLogin.passwordHash().equals(user.passwordHash())) {
                throw ApiException.localizedConflict("LOGIN_CREDENTIAL_CHANGED", "error.auth.login_credential_changed");
            }
            if (twoFactor != null && twoFactor.isLoginTwoFactorEnabled()) {
                var previous = request.getSession(false);
                if (previous != null) {
                    if (previous.getAttribute(PENDING_TWO_FACTOR_LOGIN) instanceof PendingTwoFactorLogin existing) {
                        consumeChallenge(existing.challengeId());
                    }
                    previous.invalidate();
                }
                SecurityContextHolder.clearContext();
                var session = request.getSession(true);
                request.changeSessionId();
                boolean bound = twoFactor.isBound(user.id());
                long expiresAt = clock.millis() + PENDING_TWO_FACTOR_TTL_MILLIS;
                UUID challengeId = registerPendingChallenge(expiresAt);
                session.setAttribute(
                        PENDING_TWO_FACTOR_LOGIN,
                        new PendingTwoFactorLogin(
                                challengeId,
                                user.id(),
                                user.username(),
                                sha256Hex(user.passwordHash()),
                                expiresAt,
                                bound));
                response.setHeader("Cache-Control", "no-store");
                return new TwoFactorLoginChallenge(true, bound, !bound);
            }
            saveAuthentication(authentication, request, response);
            if (user.mustChangePassword()) {
                request.getSession(false).setAttribute(TEMPORARY_CREDENTIAL, temporaryCredential(user));
            }
            users.recordLogin(user.id());
            rateLimiter.success(key);
            audit.recordLogin(user.id(), input.username(), "SUCCEEDED", request.getRemoteAddr());
            return SessionUser.from(user, canChangePasswordWithoutCurrent(user, request));
        } catch (AuthenticationException exception) {
            rateLimiter.failure(key);
            audit.recordLogin(users.findByUsername(input.username()).map(HumiteUser::id).orElse(null),
                    input.username().toLowerCase(Locale.ROOT), "FAILED", request.getRemoteAddr());
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "BAD_CREDENTIALS", "error.auth.bad_credentials");
        }
    }

    @PostMapping("/login/two-factor/verify")
    SessionUser verifyTwoFactorLogin(
            @Valid @RequestBody TwoFactorController.Verification input,
            HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        var validated = requirePendingLogin(request);
        synchronized (validated.state()) {
            if (validated.state().consumed) {
                invalidatePendingSession(validated.session());
                throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
            }
            if (!validated.pending().bound()) {
                throw ApiException.localizedForbidden("TWO_FACTOR_SETUP_REQUIRED", "error.two_factor.setup_required");
            }
            String key = request.getRemoteAddr() + ":" + validated.user().username().toLowerCase(Locale.ROOT);
            rateLimiter.check(key);
            twoFactor.verifyForLogin(validated.user().id(), input.code(), input.recovery());
            validated.state().consumed = true;
            return completePendingLogin(validated.user(), request, response);
        }
    }

    @PostMapping("/login/two-factor/enrollment")
    TwoFactorService.Enrollment beginTwoFactorLoginEnrollment(
            HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        var validated = requirePendingLogin(request);
        synchronized (validated.state()) {
            if (validated.state().consumed) {
                invalidatePendingSession(validated.session());
                throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
            }
            if (validated.pending().bound()) {
                throw ApiException.localizedConflict("TWO_FACTOR_ALREADY_BOUND", "error.two_factor.already_bound");
            }
            return twoFactor.beginForPendingLogin(validated.user());
        }
    }

    @PostMapping("/login/two-factor/confirm")
    LoginTwoFactorConfirmResponse confirmTwoFactorLoginEnrollment(
            @Valid @RequestBody TwoFactorController.Confirmation input,
            HttpServletRequest request,
            HttpServletResponse response) {
        response.setHeader("Cache-Control", "no-store");
        var validated = requirePendingLogin(request);
        synchronized (validated.state()) {
            if (validated.state().consumed) {
                invalidatePendingSession(validated.session());
                throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
            }
            if (validated.pending().bound()) {
                throw ApiException.localizedConflict("TWO_FACTOR_ALREADY_BOUND", "error.two_factor.already_bound");
            }
            var bound = twoFactor.confirmForPendingLogin(input.id(), input.code(), validated.user());
            validated.state().consumed = true;
            var sessionUser = completePendingLogin(validated.user(), request, response);
            return new LoginTwoFactorConfirmResponse(bound.recoveryCodes(), sessionUser);
        }
    }

    @PostMapping("/login/two-factor/cancel")
    ResponseEntity<Void> cancelTwoFactorLogin(HttpServletRequest request) {
        var session = request.getSession(false);
        if (session != null) {
            Object attr;
            try {
                attr = session.getAttribute(PENDING_TWO_FACTOR_LOGIN);
            } catch (IllegalStateException ignored) {
                attr = null;
            }
            if (attr instanceof PendingTwoFactorLogin pending) {
                PendingChallengeState state = pending.challengeId() == null ? null : pendingChallenges.get(pending.challengeId());
                if (state == null) {
                    invalidatePendingSession(session);
                    throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
                }
                synchronized (state) {
                    if (state.consumed) {
                        invalidatePendingSession(session);
                        throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
                    }
                    state.consumed = true;
                }
            }
            invalidatePendingSession(session);
        }
        return ResponseEntity.noContent().header("Cache-Control", "no-store").build();
    }

    private ValidatedPending requirePendingLogin(HttpServletRequest request) {
        if (twoFactor == null) {
            throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED", "error.two_factor.unconfigured");
        }
        var session = request.getSession(false);
        Object attr = null;
        if (session != null) {
            try {
                attr = session.getAttribute(PENDING_TWO_FACTOR_LOGIN);
            } catch (IllegalStateException ignored) {
                attr = null;
            }
        }
        if (session == null || !(attr instanceof PendingTwoFactorLogin pending)) {
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
        }
        if (pending.expiresAt() <= clock.millis()) {
            consumeChallenge(pending.challengeId());
            invalidatePendingSession(session);
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_EXPIRED", "error.auth.two_factor_login_expired");
        }
        PendingChallengeState state = pending.challengeId() == null ? null : pendingChallenges.get(pending.challengeId());
        if (state == null || state.consumed) {
            invalidatePendingSession(session);
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "TWO_FACTOR_LOGIN_REQUIRED", "error.auth.two_factor_login_required");
        }
        var user = users.findById(pending.userId()).orElse(null);
        if (user == null || user.status() != UserStatus.ACTIVE) {
            consumeChallenge(pending.challengeId());
            invalidatePendingSession(session);
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", "error.security.relogin_required");
        }
        if (!sha256Hex(user.passwordHash()).equals(pending.passwordHashDigest())) {
            consumeChallenge(pending.challengeId());
            invalidatePendingSession(session);
            throw ApiException.localized(HttpStatus.UNAUTHORIZED, "LOGIN_CREDENTIAL_CHANGED", "error.auth.login_credential_changed");
        }
        return new ValidatedPending(session, pending, user, state);
    }

    private UUID registerPendingChallenge(long expiresAt) {
        long now = clock.millis();
        pendingChallenges.entrySet().removeIf(entry -> entry.getValue().expiresAt <= now);
        if (pendingChallenges.size() >= MAX_PENDING_CHALLENGES) {
            pendingChallenges.entrySet().removeIf(entry -> entry.getValue().consumed);
            while (pendingChallenges.size() >= MAX_PENDING_CHALLENGES) {
                UUID oldestKey = null;
                long oldestExpiry = Long.MAX_VALUE;
                for (var entry : pendingChallenges.entrySet()) {
                    if (entry.getValue().expiresAt < oldestExpiry) {
                        oldestExpiry = entry.getValue().expiresAt;
                        oldestKey = entry.getKey();
                    }
                }
                if (oldestKey == null) {
                    break;
                }
                pendingChallenges.remove(oldestKey);
            }
        }
        UUID challengeId = UUID.randomUUID();
        pendingChallenges.put(challengeId, new PendingChallengeState(expiresAt));
        return challengeId;
    }

    private void consumeChallenge(UUID challengeId) {
        if (challengeId == null) {
            return;
        }
        PendingChallengeState state = pendingChallenges.get(challengeId);
        if (state != null) {
            synchronized (state) {
                state.consumed = true;
            }
        }
    }

    private void invalidatePendingSession(HttpSession session) {
        if (session == null) {
            return;
        }
        try {
            session.removeAttribute(PENDING_TWO_FACTOR_LOGIN);
            var authentication = SecurityContextHolder.getContext().getAuthentication();
            if (authentication == null
                    || authentication instanceof AnonymousAuthenticationToken
                    || !authentication.isAuthenticated()) {
                session.invalidate();
            }
        } catch (IllegalStateException ignored) {
            // Session may already be invalidated by a concurrent request.
        }
    }

    private SessionUser completePendingLogin(HumiteUser user, HttpServletRequest request, HttpServletResponse response) {
        var session = request.getSession(false);
        if (session != null) {
            session.removeAttribute(PENDING_TWO_FACTOR_LOGIN);
        }
        var principal = User.withUsername(user.username()).password("").roles(user.role().name()).build();
        var authentication = UsernamePasswordAuthenticationToken.authenticated(principal, null, principal.getAuthorities());
        saveAuthentication(authentication, request, response);
        if (user.mustChangePassword()) {
            request.getSession(false).setAttribute(TEMPORARY_CREDENTIAL, temporaryCredential(user));
        }
        users.recordLogin(user.id());
        rateLimiter.success(request.getRemoteAddr() + ":" + user.username().toLowerCase(Locale.ROOT));
        audit.recordLogin(user.id(), user.username(), "SUCCEEDED", request.getRemoteAddr());
        return SessionUser.from(user, canChangePasswordWithoutCurrent(user, request));
    }

    @GetMapping("/session")
    SessionUser session(Principal principal, HttpServletRequest request) {
        var user = current(principal);
        return SessionUser.from(user, canChangePasswordWithoutCurrent(user, request));
    }

    @PutMapping("/preferences")
    SessionUser updatePreferences(@Valid @RequestBody PreferencesRequest input, Principal principal, HttpServletRequest request) {
        var user = current(principal);
        String normalized = normalizePreferredLanguage(input.preferredLanguage());
        var updated = users.updatePreferredLanguage(user.id(), normalized);
        if (audit != null) {
            audit.record(
                    user.id(),
                    "USER_PREFERENCES_UPDATED",
                    "USER",
                    user.id().toString(),
                    null,
                    null,
                    null,
                    null,
                    "SUCCEEDED",
                    normalized == null ? "{\"preferredLanguage\":null}" : "{\"preferredLanguage\":\"" + normalized + "\"}");
        }
        return SessionUser.from(updated, canChangePasswordWithoutCurrent(updated, request));
    }

    private static String normalizePreferredLanguage(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if ("zh-CN".equals(trimmed) || "en".equals(trimmed)) {
            return trimmed;
        }
        throw ApiException.localizedBadRequest("INVALID_PREFERRED_LANGUAGE", "error.auth.invalid_preferred_language");
    }

    @PutMapping("/password")
    SessionUser changePassword(@Valid @RequestBody ChangePasswordRequest input, Principal principal, HttpServletRequest request) {
        var user = current(principal);
        if (input.currentPassword() == null) {
            if (!canChangePasswordWithoutCurrent(user, request)) {
                String messageKey = user.mustChangePassword()
                        ? "error.auth.current_temporary_password_required"
                        : "error.auth.current_password_required";
                throw ApiException.localizedBadRequest("CURRENT_PASSWORD_REQUIRED", messageKey);
            }
        } else if (input.currentPassword().isBlank() || !passwords.matches(input.currentPassword(), user.passwordHash())) {
            throw ApiException.localizedBadRequest("CURRENT_PASSWORD_INVALID", "error.auth.current_password_invalid");
        }
        passwordPolicy.validate(input.newPassword());
        if (!users.updatePasswordIfCurrent(user.id(), user.passwordHash(), passwords.encode(input.newPassword()))) {
            throw ApiException.localizedConflict("PASSWORD_CHANGED", "error.auth.password_changed");
        }
        var session = request.getSession(false);
        String previousSessionId = null;
        String currentSessionId = null;
        if (session != null) {
            session.removeAttribute(TEMPORARY_CREDENTIAL);
            previousSessionId = session.getId();
            currentSessionId = request.changeSessionId();
        }
        revokeOtherSessions(user.username(), previousSessionId, currentSessionId);
        audit.record(user.id(), "PASSWORD_CHANGED", "USER", user.id().toString(), null, null, null, null,
                "SUCCEEDED", "{}");
        return SessionUser.from(users.findById(user.id()).orElseThrow());
    }

    private void revokeOtherSessions(String username, String previousSessionId, String currentSessionId) {
        if (sessionRepository == null) return;
        var active = sessionRepository.findByPrincipalName(username);
        if (active == null || active.isEmpty()) return;
        for (String id : active.keySet()) {
            if (!Objects.equals(id, previousSessionId) && !Objects.equals(id, currentSessionId)) {
                sessionRepository.deleteById(id);
            }
        }
    }

    private boolean canChangePasswordWithoutCurrent(HumiteUser user, HttpServletRequest request) {
        if (!user.mustChangePassword() || user.status() != UserStatus.ACTIVE) return false;
        var session = request.getSession(false);
        return session != null && Objects.equals(session.getAttribute(TEMPORARY_CREDENTIAL), temporaryCredential(user));
    }

    private static String temporaryCredential(HumiteUser user) {
        return user.id() + ":" + sha256Hex(user.passwordHash());
    }

    private static String sha256Hex(String value) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @PostMapping("/logout")
    void logout(HttpServletRequest request, HttpServletResponse response) {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        var user = authentication == null ? null : users.findByUsername(authentication.getName()).orElse(null);
        new SecurityContextLogoutHandler().logout(request, response, authentication);
        if (user != null) audit.record(user.id(), "LOGOUT", "USER", user.id().toString(), null, null, null, null,
                "SUCCEEDED", "{}");
    }

    private HumiteUser current(Principal principal) {
        if (principal == null) throw ApiException.localized(HttpStatus.UNAUTHORIZED, "AUTH_REQUIRED", "error.security.auth_required");
        return users.findByUsername(principal.getName()).orElseThrow();
    }

    // 手动认证必须轮换会话并显式保存上下文，与 requireExplicitSave 配置配套。
    // Manual authentication rotates the session and explicitly saves its context to match requireExplicitSave.
    private void saveAuthentication(Authentication authentication, HttpServletRequest request, HttpServletResponse response) {
        var previous = request.getSession(false);
        if (previous != null) previous.invalidate();
        request.getSession(true);
        request.changeSessionId();
        var context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contextRepository.saveContext(context, request, response);
    }

    // 这里只解析字面 IP，不信任用户提供的主机名或转发头。
    // Only literal IP addresses are parsed here, not caller-provided hostnames or forwarding headers.
    static boolean isTrustedSetupAddress(String remoteAddress) {
        if (remoteAddress == null) return false;
        String literal = remoteAddress.contains("%") ? remoteAddress.substring(0, remoteAddress.indexOf('%')) : remoteAddress;
        if (!literal.matches("[0-9a-fA-F:.]+")) return false;
        try {
            InetAddress address = InetAddress.getByName(literal);
            if (address.isAnyLocalAddress() || address.isLoopbackAddress()
                    || address.isLinkLocalAddress() || address.isSiteLocalAddress()) return true;
            byte[] bytes = address.getAddress();
            return bytes.length == 16 && (bytes[0] & 0xfe) == 0xfc;
        } catch (UnknownHostException exception) {
            return false;
        }
    }

    private static boolean hasUnexpectedForwardingHeaders(HttpServletRequest request) {
        return hasNonBlankHeader(request, "X-Forwarded-For")
                || hasNonBlankHeader(request, "Forwarded")
                || hasNonBlankHeader(request, "X-Real-IP");
    }

    private static boolean hasNonBlankHeader(HttpServletRequest request, String name) {
        var headers = request.getHeaders(name);
        if (headers == null) return false;
        while (headers.hasMoreElements()) {
            String value = headers.nextElement();
            if (value != null && !value.isBlank()) return true;
        }
        return false;
    }

    public record CsrfResponse(String token, String headerName) {}
    public record SetupStatus(boolean initialized) {}
    public record LoginRequest(
            @NotBlank @Size(max = 80) String username,
            @NotBlank @Size(max = 256) String password) {}
    public record SetupRequest(
            @NotBlank @Pattern(regexp = "[a-zA-Z0-9._-]{3,80}") String username,
            @NotBlank @Size(max = 120) String displayName,
            @NotBlank @Size(max = PasswordPolicyService.MAX_PASSWORD_LENGTH) String password) {}
    public record PreferencesRequest(@Size(max = 16) String preferredLanguage) {}
    public record ChangePasswordRequest(String currentPassword,
            @NotBlank @Size(max = PasswordPolicyService.MAX_PASSWORD_LENGTH) String newPassword) {}
    public record TwoFactorLoginChallenge(boolean requiresTwoFactor, boolean bound, boolean enrollmentRequired) {}
    public record LoginTwoFactorConfirmResponse(List<String> recoveryCodes, SessionUser user) {}
    private record PendingTwoFactorLogin(
            UUID challengeId,
            UUID userId,
            String username,
            String passwordHashDigest,
            long expiresAt,
            boolean bound) implements Serializable {
        private static final long serialVersionUID = 1L;
    }
    private static final class PendingChallengeState {
        private final long expiresAt;
        private volatile boolean consumed;

        private PendingChallengeState(long expiresAt) {
            this.expiresAt = expiresAt;
        }
    }
    private record ValidatedPending(
            HttpSession session,
            PendingTwoFactorLogin pending,
            HumiteUser user,
            PendingChallengeState state) {}
    public record SessionUser(String id, String username, String displayName, UserRole role, boolean mustChangePassword,
                              boolean canChangePasswordWithoutCurrent, String preferredLanguage) {
        public SessionUser(String id, String username, String displayName, UserRole role, boolean mustChangePassword,
                           boolean canChangePasswordWithoutCurrent) {
            this(id, username, displayName, role, mustChangePassword, canChangePasswordWithoutCurrent, null);
        }

        static SessionUser from(HumiteUser user) {
            return from(user, false);
        }

        static SessionUser from(HumiteUser user, boolean canChangePasswordWithoutCurrent) {
            return new SessionUser(user.id().toString(), user.username(), user.displayName(), user.role(),
                    user.mustChangePassword(), canChangePasswordWithoutCurrent, user.preferredLanguage());
        }
    }
}
