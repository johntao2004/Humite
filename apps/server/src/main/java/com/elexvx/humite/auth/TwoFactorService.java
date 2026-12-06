package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.*;
import jakarta.servlet.http.HttpSession;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.time.*;
import java.util.*;
import org.jooq.DSLContext;
import org.jooq.Record;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Public auth gateway for the vault. Grants are session-, user-, policy- and credential-bound. */
@Service
@org.springframework.context.annotation.Profile("api")
public class TwoFactorService {
    private static final String GRANT="humite.vault.twoFactor";
    private final DSLContext db;
    private final UserRepository users;
    private final RolePermissionService permissions;
    private final PasswordEncoder passwords;
    private final TwoFactorCrypto crypto;
    private final AuditService audit;
    private final Clock clock;
    public record Policy(boolean enabled, boolean configured, long revision) {}
    public record Status(
            boolean enabled,
            boolean configured,
            boolean bound,
            boolean verified,
            long expiresAt,
            boolean loginTwoFactorEnabled) {
        public Status(boolean enabled, boolean configured, boolean bound, boolean verified, long expiresAt) {
            this(enabled, configured, bound, verified, expiresAt, false);
        }
    }
    public record Enrollment(String id, String secret, String uri, long expiresAt) {}
    public record Bound(List<String> recoveryCodes) {}
    private record BindingResult(UUID version, Bound bound) {}
    @Autowired public TwoFactorService(DSLContext db, UserRepository users, RolePermissionService permissions, PasswordEncoder passwords, TwoFactorCrypto crypto, AuditService audit) {
        this(db,users,permissions,passwords,crypto,audit,Clock.systemUTC());
    }
    TwoFactorService(DSLContext db, UserRepository users, RolePermissionService permissions, PasswordEncoder passwords, TwoFactorCrypto crypto, AuditService audit, Clock clock) {
        this.db=db;this.users=users;this.permissions=permissions;this.passwords=passwords;this.crypto=crypto;this.audit=audit;this.clock=clock;
    }
    public Policy policy() {
        var row=db.fetchOne("select enabled,revision from vault_policy where id=1");
        return new Policy(row.get("enabled",Boolean.class),crypto.configured(),row.get("revision",Long.class));
    }
    @Transactional public Policy savePolicy(boolean enabled, long revision, Principal principal) {
        var actor=permissions.actor(principal);
        if (!permissions.snapshot(principal).grants().contains("settings.security.edit")) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED","error.vault.owner_required");
        }
        if(enabled && !crypto.configured()) throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED","error.two_factor.encryption_key_missing");
        if(db.execute("update vault_policy set enabled=?,revision=revision+1 where id=1 and revision=?",enabled,revision)!=1)
            throw ApiException.localizedConflict("VAULT_POLICY_CONFLICT","error.vault.policy_conflict");
        audit(actor.id(),"VAULT_POLICY_CHANGED","SUCCEEDED"); return policy();
    }
    public boolean isLoginTwoFactorEnabled() {
        var row = db.fetchOne("select login_two_factor_enabled from security_settings where id=1");
        return row != null && Boolean.TRUE.equals(row.get(0, Boolean.class));
    }
    public Policy loginPolicy() {
        var row = db.fetchOne("select login_two_factor_enabled, login_two_factor_revision from security_settings where id=1");
        boolean enabled = row != null && Boolean.TRUE.equals(row.get("login_two_factor_enabled", Boolean.class));
        long revision = row == null || row.get("login_two_factor_revision", Long.class) == null
                ? 0L
                : row.get("login_two_factor_revision", Long.class);
        return new Policy(enabled, crypto.configured(), revision);
    }
    @Transactional public Policy saveLoginPolicy(boolean enabled, Long revision, Principal principal) {
        var actor = permissions.actor(principal);
        if (!permissions.snapshot(principal).grants().contains("settings.security.edit")) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.login_two_factor.owner_required");
        }
        if (enabled && !crypto.configured()) {
            throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED", "error.two_factor.encryption_key_missing");
        }
        if (revision != null) {
            if (db.execute(
                    "update security_settings set login_two_factor_enabled=?, login_two_factor_revision=login_two_factor_revision+1, updated_at=now() where id=1 and login_two_factor_revision=?",
                    enabled,
                    revision) != 1) {
                throw ApiException.localizedConflict("LOGIN_TWO_FACTOR_POLICY_CONFLICT", "error.login_two_factor.policy_conflict");
            }
        } else {
            db.execute(
                    "update security_settings set login_two_factor_enabled=?, login_two_factor_revision=login_two_factor_revision+1, updated_at=now() where id=1",
                    enabled);
        }
        audit.record(
                actor.id(),
                "LOGIN_TWO_FACTOR_POLICY_CHANGED",
                "SECURITY",
                "login-two-factor",
                null,
                null,
                null,
                null,
                "SUCCEEDED",
                "{\"enabled\":" + enabled + "}");
        return loginPolicy();
    }
    public boolean isBound(UUID userId) {
        var row = db.fetchOne("select secret_ciphertext is not null as bound from two_factor_credentials where user_id=?", userId);
        return row != null && Boolean.TRUE.equals(row.get("bound", Boolean.class));
    }
    private HumiteUser actor(Principal principal) { return permissions.actor(principal); }
    private HumiteUser vaultActor(Principal principal) { permissions.require(principal,"vault.use"); return permissions.actor(principal); }
    private void requireConfigured() {
        if(!crypto.configured()) throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED","error.two_factor.unconfigured");
    }
    private Policy available() {
        var policy=policy();
        if(!policy.enabled()) throw ApiException.localizedForbidden("VAULT_DISABLED","error.vault.disabled");
        if(!policy.configured()) throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED","error.two_factor.unconfigured");
        return policy;
    }
    public Status status(Principal principal, HttpSession session) {
        var actor=actor(principal); var policy=policy(); boolean loginTwoFactor=isLoginTwoFactorEnabled();
        var row=db.fetchOne("select secret_ciphertext is not null as bound,credential_version from two_factor_credentials where user_id=?",actor.id());
        boolean bound=row!=null && Boolean.TRUE.equals(row.get("bound",Boolean.class)); long expiry=0;
        if(session!=null && policy.enabled() && policy.configured() && bound) {
            Object raw=session.getAttribute(GRANT);
            if(raw instanceof String value && permissions.snapshot(principal).grants().contains("vault.use")) {
                var parts=value.split("\\|",-1);
                if(parts.length==4 && parts[0].equals(actor.id().toString()) && parts[1].equals(row.get("credential_version").toString()) && parts[2].equals(Long.toString(policy.revision()))) {
                    try { expiry=Long.parseLong(parts[3]); } catch(NumberFormatException ignored) { /* Invalid grants fail closed. */ }
                }
            }
        }
        boolean verified=expiry>clock.millis();
        if(!verified && session!=null) session.removeAttribute(GRANT);
        return new Status(policy.enabled(),policy.configured(),bound,verified,verified?expiry:0,loginTwoFactor);
    }
    public void requireVaultAccess(Principal principal, HttpSession session) {
        vaultActor(principal);
        var state=status(principal,session);
        if(!state.enabled()) throw ApiException.localizedForbidden("VAULT_DISABLED","error.vault.disabled");
        if(!state.configured()) throw ApiException.localizedConflict("TWO_FACTOR_UNCONFIGURED","error.two_factor.unconfigured");
        if(!state.bound()) throw ApiException.localizedForbidden("TWO_FACTOR_SETUP_REQUIRED","error.two_factor.setup_required");
        if(!state.verified()) throw ApiException.localizedForbidden("TWO_FACTOR_REQUIRED","error.two_factor.verify_to_enter");
    }
    public void lock(HttpSession session) { if(session!=null) session.removeAttribute(GRANT); }
    public Status renew(Principal principal, HttpSession session) {
        // A heartbeat can extend a verified visit, never create or resurrect one.
        requireVaultAccess(principal,session);
        Object value=session.getAttribute(GRANT);
        if(!(value instanceof String existing)) throw ApiException.localizedForbidden("TWO_FACTOR_REQUIRED","error.two_factor.reverify_required");
        // Preserve the versions that were verified; racing a rebind/policy change must not upgrade a grant.
        session.setAttribute(GRANT,existing.substring(0,existing.lastIndexOf('|')+1)+(clock.millis()+300_000));
        return status(principal,session);
    }
    private Record lockCredential(UUID user) {
        db.execute("insert into two_factor_credentials(user_id,credential_version,attempt_window) values (?,?,?::timestamptz) on conflict do nothing",user,UUID.randomUUID(),OffsetDateTime.ofInstant(clock.instant(),ZoneOffset.UTC));
        return db.fetchOne("select * from two_factor_credentials where user_id=? for update",user);
    }
    private void consume(Record row, UUID user) {
        var now=OffsetDateTime.ofInstant(clock.instant(),ZoneOffset.UTC);
        boolean reset=row.get("attempt_window",OffsetDateTime.class).isBefore(now.minusMinutes(5));
        int attempts=reset?0:row.get("attempts",Integer.class);
        if(attempts>=8) throw ApiException.localized(HttpStatus.TOO_MANY_REQUESTS,"TWO_FACTOR_RATE_LIMITED","error.two_factor.rate_limited");
        db.execute("update two_factor_credentials set attempts=?,attempt_window=?::timestamptz where user_id=?",attempts+1,reset?now:row.get("attempt_window"),user);
    }
    private void password(HumiteUser actor,String password) {
        if(password==null || password.length()>256 || !passwords.matches(password,actor.passwordHash()))
            throw ApiException.localizedBadRequest("PASSWORD_INVALID","error.two_factor.password_invalid");
    }
    private Enrollment createPendingEnrollment(HumiteUser actor) {
        String secret=Totp.newSecret(); UUID id=UUID.randomUUID(); var expires=clock.instant().plusSeconds(600);
        db.execute("update two_factor_credentials set pending_ciphertext=?,pending_id=?,pending_expires_at=?::timestamptz where user_id=?",crypto.encrypt(actor.id(),secret),id,OffsetDateTime.ofInstant(expires,ZoneOffset.UTC),actor.id());
        String label=URLEncoder.encode("Humite:"+actor.username(),StandardCharsets.UTF_8).replace("+","%20");
        return new Enrollment(id.toString(),secret,"otpauth://totp/"+label+"?secret="+secret+"&issuer=Humite&algorithm=SHA1&digits=6&period=30",expires.toEpochMilli());
    }
    private BindingResult completePendingEnrollment(Record row, UUID enrollmentId, String code, HumiteUser actor) {
        OffsetDateTime pendingExpiresAt=row.get("pending_expires_at",OffsetDateTime.class);
        if(row.get("secret_ciphertext")!=null || !Objects.equals(enrollmentId,row.get("pending_id")) || row.get("pending_ciphertext")==null || pendingExpiresAt==null || !pendingExpiresAt.toInstant().isAfter(clock.instant()))
            throw ApiException.localizedConflict("TWO_FACTOR_ENROLLMENT_EXPIRED","error.two_factor.enrollment_expired");
        long step=Totp.match(crypto.decrypt(actor.id(),row.get("pending_ciphertext",String.class)),code,clock.millis(),-1);
        if(step<0) { audit(actor.id(),"TWO_FACTOR_BIND","FAILED"); throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID","error.two_factor.code_invalid_or_expired"); }
        UUID version=UUID.randomUUID();
        db.execute("update two_factor_credentials set secret_ciphertext=pending_ciphertext,pending_ciphertext=null,pending_id=null,pending_expires_at=null,credential_version=?,last_step=?,attempts=0 where user_id=?",version,step,actor.id());
        db.execute("delete from two_factor_recovery_codes where user_id=?",actor.id());
        List<String> codes=new ArrayList<>();
        SecureRandom random=new SecureRandom();
        for(int i=0;i<10;i++) {
            byte[] bytes=new byte[16]; random.nextBytes(bytes);
            String raw=HexFormat.of().withUpperCase().formatHex(bytes);
            String printable=String.join("-",raw.substring(0,8),raw.substring(8,16),raw.substring(16,24),raw.substring(24)); codes.add(printable);
            db.execute("insert into two_factor_recovery_codes(user_id,code_hash) values (?,?)",actor.id(),hash(actor.id(),raw));
        }
        audit(actor.id(),"TWO_FACTOR_BIND","SUCCEEDED");
        return new BindingResult(version,new Bound(List.copyOf(codes)));
    }
    @Transactional(noRollbackFor=ApiException.class)
    public Enrollment begin(String password, Principal principal) {
        var actor=actor(principal); requireConfigured(); var row=lockCredential(actor.id()); consume(row,actor.id()); password(actor,password);
        if(row.get("secret_ciphertext")!=null) throw ApiException.localizedConflict("TWO_FACTOR_ALREADY_BOUND","error.two_factor.already_bound");
        return createPendingEnrollment(actor);
    }
    @Transactional(noRollbackFor=ApiException.class)
    public Bound confirm(UUID enrollmentId, String code, Principal principal, HttpSession session) {
        var actor=actor(principal); requireConfigured(); var policy=policy(); var row=lockCredential(actor.id()); consume(row,actor.id());
        var result=completePendingEnrollment(row,enrollmentId,code,actor);
        if(session!=null && policy.enabled() && permissions.snapshot(principal).grants().contains("vault.use")) {
            grant(session,actor.id(),result.version(),policy.revision());
        }
        return result.bound();
    }
    @Transactional(noRollbackFor=ApiException.class)
    public Status verify(String code, boolean recovery, Principal principal, HttpSession session) {
        var actor=vaultActor(principal); var policy=available(); var row=lockCredential(actor.id()); consume(row,actor.id());
        validate(row,actor.id(),code,recovery);
        grant(session,actor.id(),row.get("credential_version",UUID.class),policy.revision());
        audit(actor.id(),recovery?"TWO_FACTOR_RECOVERY":"TWO_FACTOR_VERIFY","SUCCEEDED"); return status(principal,session);
    }
    @Transactional(noRollbackFor=ApiException.class)
    public void verifyForLogin(UUID userId, String code, boolean recovery) {
        requireConfigured();
        var row = db.fetchOne("select * from two_factor_credentials where user_id=? for update", userId);
        if (row == null || row.get("secret_ciphertext") == null) {
            throw ApiException.localizedForbidden("TWO_FACTOR_SETUP_REQUIRED", "error.two_factor.setup_required");
        }
        consume(row, userId);
        validate(row, userId, code, recovery);
        audit(userId, recovery ? "TWO_FACTOR_RECOVERY" : "TWO_FACTOR_VERIFY", "SUCCEEDED");
    }
    @Transactional(noRollbackFor=ApiException.class)
    public Enrollment beginForPendingLogin(HumiteUser actor) {
        requireConfigured();
        var row = lockCredential(actor.id());
        if (row.get("secret_ciphertext") != null) {
            throw ApiException.localizedConflict("TWO_FACTOR_ALREADY_BOUND", "error.two_factor.already_bound");
        }
        return createPendingEnrollment(actor);
    }
    @Transactional(noRollbackFor=ApiException.class)
    public Bound confirmForPendingLogin(UUID enrollmentId, String code, HumiteUser actor) {
        requireConfigured();
        var row = lockCredential(actor.id());
        consume(row, actor.id());
        if (row.get("secret_ciphertext") != null) {
            throw ApiException.localizedConflict("TWO_FACTOR_ALREADY_BOUND", "error.two_factor.already_bound");
        }
        return completePendingEnrollment(row, enrollmentId, code, actor).bound();
    }
    @Transactional(noRollbackFor=ApiException.class)
    void verifyForPasswordReset(UUID userId, String code, boolean recovery, Runnable afterVerified) {
        requireConfigured();
        var row = db.fetchOne("select * from two_factor_credentials where user_id=? for update", userId);
        if (row == null || row.get("secret_ciphertext") == null) {
            throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
        }
        consume(row, userId);
        String normalizedRecovery = null;
        long matchedStep = -1L;
        if (recovery) {
            normalizedRecovery = code == null ? "" : code.replace("-", "").strip().toUpperCase(Locale.ROOT);
            if (!normalizedRecovery.matches("[0-9A-F]{32}")
                    || db.fetchOptional(
                            "select 1 from two_factor_recovery_codes where user_id=? and code_hash=?",
                            userId,
                            hash(userId, normalizedRecovery)).isEmpty()) {
                audit(userId, "TWO_FACTOR_VERIFY", "FAILED");
                throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
            }
        } else {
            matchedStep = Totp.match(
                    crypto.decrypt(userId, row.get("secret_ciphertext", String.class)),
                    code,
                    clock.millis(),
                    row.get("last_step", Long.class));
            if (matchedStep < 0L) {
                audit(userId, "TWO_FACTOR_VERIFY", "FAILED");
                throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
            }
        }
        if (afterVerified != null) {
            afterVerified.run();
        }
        db.execute("update two_factor_credentials set attempts=0 where user_id=?", userId);
        if (recovery) {
            int deleted = db.execute(
                    "delete from two_factor_recovery_codes where user_id=? and code_hash=?",
                    userId,
                    hash(userId, normalizedRecovery));
            if (deleted != 1) {
                throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID", "error.recovery.two_factor_invalid");
            }
        } else {
            db.execute("update two_factor_credentials set last_step=? where user_id=?", matchedStep, userId);
        }
        audit(userId, recovery ? "TWO_FACTOR_RECOVERY" : "TWO_FACTOR_VERIFY", "SUCCEEDED");
    }
    private void validate(Record row, UUID user, String code, boolean recovery) {
        if(row.get("secret_ciphertext")==null) throw ApiException.localizedForbidden("TWO_FACTOR_SETUP_REQUIRED","error.two_factor.setup_required");
        boolean valid=false;
        if(recovery) {
            String normalized=code==null?"":code.replace("-","").strip().toUpperCase(Locale.ROOT);
            if(normalized.matches("[0-9A-F]{32}")) valid=db.execute("delete from two_factor_recovery_codes where user_id=? and code_hash=?",user,hash(user,normalized))==1;
        } else {
            long step=Totp.match(crypto.decrypt(user,row.get("secret_ciphertext",String.class)),code,clock.millis(),row.get("last_step",Long.class));
            if(step>=0) { db.execute("update two_factor_credentials set last_step=? where user_id=?",step,user); valid=true; }
        }
        if(!valid) { audit(user,"TWO_FACTOR_VERIFY","FAILED"); throw ApiException.localizedBadRequest("TWO_FACTOR_INVALID","error.two_factor.code_invalid_or_used"); }
        db.execute("update two_factor_credentials set attempts=0 where user_id=?",user);
    }
    @Transactional(noRollbackFor=ApiException.class)
    public void reset(String password,String code,boolean recovery,Principal principal,HttpSession session) {
        var actor=actor(principal); requireConfigured(); var row=lockCredential(actor.id()); consume(row,actor.id()); password(actor,password); validate(row,actor.id(),code,recovery);
        db.execute("update two_factor_credentials set secret_ciphertext=null,pending_ciphertext=null,pending_id=null,pending_expires_at=null,last_step=-1,credential_version=? where user_id=?",UUID.randomUUID(),actor.id());
        db.execute("delete from two_factor_recovery_codes where user_id=?",actor.id()); lock(session); audit(actor.id(),"TWO_FACTOR_RESET","SUCCEEDED");
    }
    private void grant(HttpSession session,UUID user,UUID version,long revision) {
        session.setAttribute(GRANT,user+"|"+version+"|"+revision+"|"+(clock.millis()+300_000));
    }
    private String hash(UUID user,String code) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest((user+":"+code).getBytes(StandardCharsets.UTF_8))); }
        catch(NoSuchAlgorithmException e) { throw new IllegalStateException(e); }
    }
    private void audit(UUID user,String event,String outcome) { audit.record(user,event,"SECURITY","two-factor",null,null,null,null,outcome,"{}"); }
}
