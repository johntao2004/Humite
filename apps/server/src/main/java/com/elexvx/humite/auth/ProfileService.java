package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import java.util.Locale;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.crypto.password.PasswordEncoder;

@org.springframework.context.annotation.Profile("api")
@Service
// 敏感资料修改先验证当前密码，用户名变更时撤销旧用户名会话。
// Verifies the current password before profile changes and revokes old-username sessions after renaming.
public class ProfileService {
    private final UserRepository users;
    private final PasswordEncoder passwords;
    private final AuditService audit;
    public ProfileService(UserRepository users, PasswordEncoder passwords, AuditService audit) {
        this.users = users; this.passwords = passwords; this.audit = audit;
    }
    @Transactional
    public HumiteUser update(String actor, String username, String displayName, String currentPassword) {
        var user = users.findByUsername(actor).orElseThrow(() -> ApiException.localizedForbidden("AUTH_REQUIRED", "error.security.relogin_required"));
        if (!passwords.matches(currentPassword, user.passwordHash()))
            throw ApiException.localizedForbidden("CURRENT_PASSWORD_INVALID", "error.auth.current_password_invalid");
        String normalized = username.toLowerCase(Locale.ROOT);
        if (users.findByUsername(normalized).filter(other -> !other.id().equals(user.id())).isPresent())
            throw ApiException.localizedConflict("USERNAME_EXISTS", "error.profile.username_exists");
        var updated = users.updateProfile(user.id(), normalized, displayName.trim());
        if (!user.username().equals(normalized)) users.revokeSessionsByUsername(user.username());
        audit.record(user.id(), "PROFILE_UPDATED", "USER", user.id().toString(), null, null, null, null, "SUCCEEDED", "{}");
        return updated;
    }
}
