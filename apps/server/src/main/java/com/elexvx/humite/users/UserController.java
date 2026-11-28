package com.elexvx.humite.users;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.security.Principal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.context.annotation.Profile;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@Profile("api")
@RequestMapping("/api/v1/users")
@PreAuthorize("hasAnyRole('OWNER','ADMIN')")
// 管理账户状态、临时密码和撤销会话，角色组合的额外限制在各操作中检查。
// Manages account status, temporary passwords and session revocation with additional role checks per operation.
public class UserController {
    private final UserRepository users;
    private final com.elexvx.humite.auth.SessionLifecycleService sessions;
    private final PasswordEncoder passwords;
    private final AuditService audit;
    private final com.elexvx.humite.auth.PasswordPolicyService passwordPolicy;

    public UserController(UserRepository users, PasswordEncoder passwords, AuditService audit, com.elexvx.humite.auth.PasswordPolicyService passwordPolicy, com.elexvx.humite.auth.SessionLifecycleService sessions) {
        this.sessions=sessions;
        this.users = users;
        this.passwords = passwords;
        this.audit = audit; this.passwordPolicy=passwordPolicy;
    }

    @GetMapping
    UserList list() {
        return new UserList(users.findAll().stream().map(ManagedUser::from).toList());
    }

    @PostMapping
    CreatedUser create(@Valid @RequestBody CreateUser input, Principal principal) {
        var actor = actor(principal);
        if (input.role() == UserRole.OWNER) {
            throw ApiException.localizedForbidden("OWNER_CREATION_FORBIDDEN", "error.user.owner_creation_forbidden");
        }
        if (input.role() == UserRole.ADMIN && actor.role() != UserRole.OWNER) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.user.owner_required_create_admin");
        }
        if (users.findByUsername(input.username()).isPresent()) {
            throw ApiException.localizedConflict("USERNAME_EXISTS", "error.user.username_exists");
        }
        String temporaryPassword = temporaryPassword();
        var user = users.create(input.username(), input.displayName(), passwords.encode(temporaryPassword), input.role(), true);
        audit.record(actor.id(), "USER_CREATED", "USER", user.id().toString(), null, null, null, null, "SUCCEEDED", "{}");
        return new CreatedUser(ManagedUser.from(user), temporaryPassword);
    }

    @PatchMapping("/{id}/status")
    ManagedUser toggle(@PathVariable UUID id, Principal principal) {
        var actor = actor(principal);
        var target = users.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("USER_NOT_FOUND", "error.user.not_found"));
        ensureCanManage(actor, target);
        if (target.role() == UserRole.OWNER) {
            throw ApiException.localizedForbidden("OWNER_DISABLE_FORBIDDEN", "error.user.owner_disable_forbidden");
        }
        if (target.id().equals(actor.id())) {
            throw ApiException.localizedConflict("SELF_DISABLE_FORBIDDEN", "error.user.self_disable_forbidden");
        }
        var updated = users.toggleStatus(id);
        audit.record(actor.id(), "USER_STATUS_CHANGED", "USER", target.id().toString(), null, null, null, null,
                "SUCCEEDED", "{\"status\":\"" + updated.status().name() + "\"}");
        return ManagedUser.from(updated);
    }

    @PostMapping("/{id}/temporary-password")
    TemporaryPassword resetTemporaryPassword(@PathVariable UUID id, Principal principal) {
        var actor = actor(principal);
        var target = users.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("USER_NOT_FOUND", "error.user.not_found"));
        ensureCanManage(actor, target);
        if (target.id().equals(actor.id())) {
            throw ApiException.localizedConflict("SELF_RESET_FORBIDDEN", "error.user.self_reset_forbidden");
        }
        String temporaryPassword = temporaryPassword();
        users.setTemporaryPassword(id, passwords.encode(temporaryPassword));
        audit.record(actor.id(), "USER_TEMPORARY_PASSWORD_RESET", "USER", id.toString(), null, null, null, null,
                "SUCCEEDED", "{}");
        return new TemporaryPassword(target.username(), temporaryPassword);
    }

    @PostMapping("/{id}/sessions/revoke")
    void revokeSessions(@PathVariable UUID id, Principal principal) {
        var actor = actor(principal);
        var target = users.findById(id)
                .orElseThrow(() -> ApiException.localizedNotFound("USER_NOT_FOUND", "error.user.not_found"));
        ensureCanManage(actor, target);
        if (target.id().equals(actor.id())) {
            throw ApiException.localizedConflict("SELF_REVOKE_FORBIDDEN", "error.user.self_revoke_forbidden");
        }
        sessions.requestRevocation(target.username());
        audit.record(actor.id(), "USER_SESSIONS_REVOKED", "USER", id.toString(), null, null, null, null,
                "SUCCEEDED", "{}");
    }

    private HumiteUser actor(Principal principal) {
        return users.findByUsername(principal.getName()).orElseThrow();
    }

    private void ensureCanManage(HumiteUser actor, HumiteUser target) {
        if (actor.role() == UserRole.ADMIN && target.role() != UserRole.MEMBER) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.user.admin_only_members");
        }
    }

    private String temporaryPassword() {
        return passwordPolicy.temporaryPassword();
    }

    public record CreateUser(
            @NotBlank @Pattern(regexp = "[a-z0-9._-]{3,80}") String username,
            @NotBlank @Size(max = 120) String displayName,
            @NotNull UserRole role) {}
    public record CreatedUser(ManagedUser user, String temporaryPassword) {}
    public record TemporaryPassword(String username, String temporaryPassword) {}
    public record UserList(List<ManagedUser> items) {}
    public record ManagedUser(String id, String username, String displayName, UserRole role, UserStatus status,
                              boolean mustChangePassword, OffsetDateTime createdAt, OffsetDateTime lastLoginAt) {
        static ManagedUser from(HumiteUser user) {
            return new ManagedUser(user.id().toString(), user.username(), user.displayName(), user.role(), user.status(),
                    user.mustChangePassword(), user.createdAt(), user.lastLoginAt());
        }
    }
}
