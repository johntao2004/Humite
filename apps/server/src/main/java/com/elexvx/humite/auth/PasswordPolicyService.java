package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import jakarta.validation.constraints.*;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Locale;
import org.jooq.DSLContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class PasswordPolicyService {
    public static final int MAX_PASSWORD_LENGTH = 64;

    private final DSLContext db;
    private final UserRepository users;
    private final AuditService audit;
    private final HumiteMessages messages;
    private final RolePermissionService permissions;

    public PasswordPolicyService(DSLContext db, UserRepository users, AuditService audit) {
        this(db, users, audit, (HumiteMessages) null, null);
    }

    @Autowired
    public PasswordPolicyService(
            DSLContext db,
            UserRepository users,
            AuditService audit,
            ObjectProvider<HumiteMessages> messagesProvider,
            ObjectProvider<RolePermissionService> permissionsProvider) {
        this(db, users, audit,
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                permissionsProvider == null ? null : permissionsProvider.getIfAvailable());
    }

    PasswordPolicyService(DSLContext db, UserRepository users, AuditService audit, HumiteMessages messages) {
        this(db, users, audit, messages, null);
    }

    PasswordPolicyService(DSLContext db, UserRepository users, AuditService audit, HumiteMessages messages, RolePermissionService permissions) {
        this.db = db;
        this.users = users;
        this.audit = audit;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
        this.permissions = permissions;
    }

    public record Policy(@Min(8) @Max(MAX_PASSWORD_LENGTH) int minLength, @NotNull Boolean requireUppercase,
        @NotNull Boolean requireLowercase, @NotNull Boolean requireDigit, @NotNull Boolean requireSpecial) {}
    public Policy policy() {
        var r=db.fetchOne("select * from password_policy where id=1");
        return new Policy(r.get("min_length",Integer.class),r.get("require_uppercase",Boolean.class),
            r.get("require_lowercase",Boolean.class),r.get("require_digit",Boolean.class),r.get("require_special",Boolean.class));
    }
    @Transactional
    public Policy save(String username, Policy policy) {
        var actor=users.findByUsername(username).orElseThrow();
        boolean allowed = permissions != null
                ? permissions.snapshot(() -> username).grants().contains("settings.security.edit")
                : actor.role() == UserRole.OWNER;
        if (!allowed) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.password_policy.owner_required");
        }
        db.execute("update password_policy set min_length=?,require_uppercase=?,require_lowercase=?,require_digit=?,require_special=? where id=1",
            policy.minLength(),policy.requireUppercase(),policy.requireLowercase(),policy.requireDigit(),policy.requireSpecial());
        audit.record(actor.id(),"PASSWORD_POLICY_CHANGED","SECURITY","password-policy",null,null,null,null,"SUCCEEDED","{}");
        return policy();
    }
    // 新密码入口共用当前规则；登录验证已有哈希，不在这里重新判定旧密码复杂度。
    // New-password entry points share current rules; login verifies existing hashes rather than rechecking old-password complexity here.
    public void validate(String password) { validate(password, policy(), messages); }

    static void validate(String password, Policy policy) {
        validate(password, policy, HumiteMessages.defaultInstance());
    }

    static void validate(String password, Policy policy, HumiteMessages messages) {
        HumiteMessages resolvedMessages = messages != null ? messages : HumiteMessages.defaultInstance();
        Locale locale = resolvedMessages.currentLocale();
        var errors = new ArrayList<String>();
        if (password == null || password.length() < policy.minLength() || password.length() > MAX_PASSWORD_LENGTH) {
            errors.add(resolvedMessages.get(
                    locale,
                    "error.password_policy.rule.length",
                    String.valueOf(policy.minLength()),
                    String.valueOf(MAX_PASSWORD_LENGTH)));
        }
        String value = password == null ? "" : password;
        if (value.isBlank()) {
            errors.add(resolvedMessages.get(locale, "error.password_policy.rule.not_blank"));
        }
        if (policy.requireUppercase() && !value.matches("(?s).*[A-Z].*")) {
            errors.add(resolvedMessages.get(locale, "error.password_policy.rule.uppercase"));
        }
        if (policy.requireLowercase() && !value.matches("(?s).*[a-z].*")) {
            errors.add(resolvedMessages.get(locale, "error.password_policy.rule.lowercase"));
        }
        if (policy.requireDigit() && !value.matches("(?s).*[0-9].*")) {
            errors.add(resolvedMessages.get(locale, "error.password_policy.rule.digit"));
        }
        if (policy.requireSpecial() && !value.matches("(?s).*[\\x21-\\x2f\\x3a-\\x40\\x5b-\\x60\\x7b-\\x7e].*")) {
            errors.add(resolvedMessages.get(locale, "error.password_policy.rule.special"));
        }
        if (!errors.isEmpty()) {
            String joined = errors.get(0);
            for (int i = 1; i < errors.size(); i++) {
                joined = resolvedMessages.get(locale, "error.password_policy.join", joined, errors.get(i));
            }
            throw ApiException.localizedBadRequest("PASSWORD_POLICY_VIOLATION", "error.password_policy.violation", joined);
        }
    }
    public String temporaryPassword() {
        var policy=policy(); var random=new SecureRandom(); var value=new StringBuilder("Aa7!");
        String alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%&*_-";
        while(value.length()<Math.max(26,policy.minLength())) value.append(alphabet.charAt(random.nextInt(alphabet.length())));
        for(int i=value.length()-1;i>0;i--) {int j=random.nextInt(i+1);char c=value.charAt(i);value.setCharAt(i,value.charAt(j));value.setCharAt(j,c);}
        return value.toString();
    }
}
