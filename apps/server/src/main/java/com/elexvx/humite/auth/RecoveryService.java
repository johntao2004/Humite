package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteLocaleFilter;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.common.RequestLocaleResolver;
import com.elexvx.humite.users.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;
import org.jooq.DSLContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.i18n.LocaleContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

@Service
@org.springframework.context.annotation.Profile("api")
public class RecoveryService {
    private final DSLContext db;
    private final UserRepository users;
    private final PasswordEncoder passwords;
    private final MailService mail;
    private final AuditService audit;
    private final com.elexvx.humite.auth.PasswordPolicyService passwordPolicy;
    private final HumiteMessages messages;
    private final SiteSettingsService siteSettings;
    private final TwoFactorService twoFactor;
    private final TwoFactorCrypto twoFactorCrypto;

    public RecoveryService(
            DSLContext db,
            UserRepository users,
            PasswordEncoder passwords,
            MailService mail,
            AuditService audit,
            com.elexvx.humite.auth.PasswordPolicyService passwordPolicy) {
        this(db, users, passwords, mail, audit, passwordPolicy, (HumiteMessages) null, (SiteSettingsService) null, null, null);
    }

    @Autowired
    public RecoveryService(
            DSLContext db,
            UserRepository users,
            PasswordEncoder passwords,
            MailService mail,
            AuditService audit,
            com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
            ObjectProvider<HumiteMessages> messagesProvider,
            ObjectProvider<SiteSettingsService> siteSettingsProvider,
            ObjectProvider<TwoFactorService> twoFactorProvider,
            ObjectProvider<TwoFactorCrypto> twoFactorCryptoProvider) {
        this(
                db,
                users,
                passwords,
                mail,
                audit,
                passwordPolicy,
                messagesProvider == null ? null : messagesProvider.getIfAvailable(),
                siteSettingsProvider == null ? null : siteSettingsProvider.getIfAvailable(),
                twoFactorProvider == null ? null : twoFactorProvider.getIfAvailable(),
                twoFactorCryptoProvider == null ? null : twoFactorCryptoProvider.getIfAvailable());
    }

    RecoveryService(
            DSLContext db,
            UserRepository users,
            PasswordEncoder passwords,
            MailService mail,
            AuditService audit,
            com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
            HumiteMessages messages,
            SiteSettingsService siteSettings) {
        this(db, users, passwords, mail, audit, passwordPolicy, messages, siteSettings, null, null);
    }

    RecoveryService(
            DSLContext db,
            UserRepository users,
            PasswordEncoder passwords,
            MailService mail,
            AuditService audit,
            com.elexvx.humite.auth.PasswordPolicyService passwordPolicy,
            HumiteMessages messages,
            SiteSettingsService siteSettings,
            TwoFactorService twoFactor,
            TwoFactorCrypto twoFactorCrypto) {
        this.db = db;
        this.users = users;
        this.passwords = passwords;
        this.mail = mail;
        this.audit = audit;
        this.passwordPolicy = passwordPolicy;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
        this.siteSettings = siteSettings;
        this.twoFactor = twoFactor;
        this.twoFactorCrypto = twoFactorCrypto;
    }

    public record RecoveryOptions(boolean mailEnabled, boolean twoFactorConfigured) {}

    public RecoveryOptions options() {
        return new RecoveryOptions(
                mail.settings().enabled(),
                twoFactorCrypto != null && twoFactorCrypto.configured());
    }

    @Transactional(noRollbackFor = ApiException.class)
    public void resetWithTwoFactor(String username, String code, boolean recovery, String newPassword) {
        if (twoFactorCrypto == null || !twoFactorCrypto.configured() || twoFactor == null) {
            throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED", "error.two_factor.unconfigured");
        }
        String normalized = username == null ? "" : username.trim();
        var user = normalized.isBlank()
                ? null
                : users.findByUsername(normalized).filter(u -> u.status() == UserStatus.ACTIVE).orElse(null);
        if (user == null) {
            throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
        }
        if (mail.settings().enabled() && !email(user.id()).isBlank()) {
            throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
        }
        twoFactor.verifyForPasswordReset(user.id(), code, recovery, () -> passwordPolicy.validate(newPassword));
        users.updatePassword(user.id(), passwords.encode(newPassword));
        users.revokeSessions(user.id());
        db.execute("delete from recovery_tokens where user_id=?", user.id());
        audit.record(user.id(), "PASSWORD_RESET", "USER", user.id().toString(), null, null, null, null, "SUCCEEDED", "{}");
    }

    public String email(UUID id) { return db.fetchOptional("select email from recovery_mailboxes where user_id=?",id).map(r->r.get(0,String.class)).orElse(""); }
    @Transactional
    public void bind(HumiteUser user, String email, String password) {
        if (!passwords.matches(password,user.passwordHash())) {
            throw ApiException.localizedBadRequest("CURRENT_PASSWORD_INVALID", "error.auth.current_password_invalid");
        }
        issue(user, email.toLowerCase(Locale.ROOT).trim(), "BIND");
    }
    @Transactional
    public void request(String email) {
        if (!mail.settings().enabled()) {
            throw ApiException.localizedBadRequest("MAIL_DISABLED", "error.mail.disabled");
        }
        var id = db.fetchOptional("select user_id from recovery_mailboxes where email=?",email.toLowerCase(Locale.ROOT).trim()).map(r->r.get(0,UUID.class));
        id.flatMap(users::findById).filter(u->u.status()==UserStatus.ACTIVE).ifPresent(user -> {
            try { issue(user,email.toLowerCase(Locale.ROOT).trim(),"RESET"); }
            catch (ApiException e) { /* 保护账户存在性；站点所有者可通过测试邮件诊断投递。 */ // Keep account existence private; owner can diagnose delivery with test mail.
                audit.record(user.id(),"PASSWORD_RESET_MAIL_FAILED","USER",user.id().toString(),null,null,null,null,"FAILED","{}");
            }
        });
    }
    // 明文令牌仅进入邮件链接，数据库保存摘要及签发时密码哈希以识别失效链接。
    // The raw token goes only into the email link; storage keeps its digest and issuance-time password hash to detect stale links.
    private void issue(HumiteUser user, String email, String purpose) {
        // 按用户串行化签发和消费，不直接访问其他模块的表。
        // Serialize issuance/consumption per user without accessing another module's tables.
        db.execute("select pg_advisory_xact_lock(hashtext(?))","recovery:"+user.id());
        byte[] bytes = new byte[32]; new SecureRandom().nextBytes(bytes);
        String token=Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        db.execute("delete from recovery_tokens where expires_at<now() or (user_id=? and purpose=?)",user.id(),purpose);
        db.execute("insert into recovery_tokens values(?,?,?,?,?,now()+interval '30 minutes')",hash(token),user.id(),purpose,email,user.passwordHash());
        Locale targetLocale = resolveEmailLocale(user);
        String subjectKey = "BIND".equals(purpose) ? "mail.recovery.bind.subject" : "mail.recovery.reset.subject";
        String bodyKey = "BIND".equals(purpose) ? "mail.recovery.bind.body" : "mail.recovery.reset.body";
        String link = mail.settings().publicUrl() + "/recover#" + purpose.toLowerCase(Locale.ROOT) + "=" + token;
        try {
            mail.send(email, messages.get(targetLocale, subjectKey), messages.get(targetLocale, bodyKey, link));
        }
        catch (RuntimeException e) { db.execute("delete from recovery_tokens where token_hash=?",hash(token)); throw e; }
    }
    // 消费令牌与更新身份处于同一事务；密码或绑定邮箱变化会使旧重置链接失效。
    // Token consumption and identity updates share a transaction; changed passwords or bound email invalidate old reset links.
    @Transactional
    public void consume(String token, String purpose, String newPassword) {
        String digest=hash(token);
        var candidate=db.fetchOptional("select user_id from recovery_tokens where token_hash=?",digest).orElseThrow(RecoveryService::invalid);
        UUID id=candidate.get(0,UUID.class);
        db.execute("select pg_advisory_xact_lock(hashtext(?))","recovery:"+id);
        var row=db.fetchOptional("delete from recovery_tokens where token_hash=? and purpose=? and expires_at>now() returning *",digest,purpose).orElseThrow(RecoveryService::invalid);
        var user=users.findById(id).filter(u->u.status()==UserStatus.ACTIVE).orElseThrow(RecoveryService::invalid);
        if (!user.passwordHash().equals(row.get("password_hash",String.class))) throw invalid();
        String email=row.get("email",String.class);
        if (purpose.equals("BIND")) {
            if (db.fetchOptional("select 1 from recovery_mailboxes where email=? and user_id<>?",email,id).isPresent()) {
                throw ApiException.localizedBadRequest("EMAIL_UNAVAILABLE", "error.recovery.email_unavailable");
            }
            db.execute("insert into recovery_mailboxes values(?,?) on conflict(user_id) do update set email=excluded.email",id,email);
        } else {
            if (!email.equals(email(id))) throw invalid();
            passwordPolicy.validate(newPassword);
            users.updatePassword(id,passwords.encode(newPassword)); users.revokeSessions(id);
        }
        db.execute("delete from recovery_tokens where user_id=?",id);
        audit.record(id,purpose.equals("BIND")?"RECOVERY_EMAIL_VERIFIED":"PASSWORD_RESET","USER",id.toString(),null,null,null,null,"SUCCEEDED","{}");
    }

    Locale resolveEmailLocale(HumiteUser user) {
        Locale preferred = RequestLocaleResolver.normalizeCanonicalTag(user != null ? user.preferredLanguage() : null);
        if (preferred != null) {
            return preferred;
        }
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            var request = attrs.getRequest();
            if (request != null) {
                Locale fromHeaders = RequestLocaleResolver.resolveFromHeaders(request);
                if (fromHeaders != null) {
                    return fromHeaders;
                }
            }
        } else {
            Locale filterLocale = HumiteLocaleFilter.activeLocale();
            if (filterLocale != null) {
                return RequestLocaleResolver.EN.getLanguage().equalsIgnoreCase(filterLocale.getLanguage())
                        ? RequestLocaleResolver.EN
                        : RequestLocaleResolver.ZH_CN;
            }
            LocaleContext context = LocaleContextHolder.getLocaleContext();
            if (context != null && context.getLocale() != null) {
                String lang = context.getLocale().getLanguage();
                if ("zh".equalsIgnoreCase(lang)) {
                    return RequestLocaleResolver.ZH_CN;
                }
                if ("en".equalsIgnoreCase(lang)) {
                    return RequestLocaleResolver.EN;
                }
            }
        }
        if (siteSettings != null) {
            try {
                SiteSettingsService.Settings current = siteSettings.current();
                if (current != null) {
                    Locale siteDefault = RequestLocaleResolver.normalizeCanonicalTag(current.defaultLanguage());
                    if (siteDefault != null) {
                        return siteDefault;
                    }
                }
            } catch (RuntimeException ignored) {
                // Fail open if site settings cannot be read.
            }
        }
        return RequestLocaleResolver.ZH_CN;
    }

    static String hash(String token) {
        if (token==null || !token.matches("[A-Za-z0-9_-]{43}")) throw invalid();
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private static ApiException invalid() {
        return ApiException.localizedBadRequest("RECOVERY_LINK_INVALID", "error.recovery.link_invalid");
    }
}
