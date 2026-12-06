package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import jakarta.servlet.http.HttpSession;
import java.time.Instant;
import java.util.List;
import org.jooq.DSLContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SessionLifecycleService {
    private final DSLContext db;
    private final UserRepository users;
    private final AuditService audit;
    private final RolePermissionService permissions;
    public SessionLifecycleService(DSLContext db, UserRepository users, AuditService audit) {
        this(db, users, audit, (RolePermissionService) null);
    }
    @Autowired
    public SessionLifecycleService(DSLContext db, UserRepository users, AuditService audit, ObjectProvider<RolePermissionService> permissions) {
        this(db, users, audit, permissions == null ? null : permissions.getIfAvailable());
    }
    private SessionLifecycleService(DSLContext db, UserRepository users, AuditService audit, RolePermissionService permissions) {
        this.db=db; this.users=users; this.audit=audit; this.permissions=permissions;
    }
    public int maxMinutes() {
        return db.fetchOne("select session_max_minutes from security_settings where id=1").get(0,Integer.class);
    }
    @Transactional
    public int savePolicy(String username, int minutes) {
        var actor=users.findByUsername(username).orElseThrow();
        boolean allowed = permissions != null
                ? permissions.snapshot(() -> username).grants().contains("settings.security.edit")
                : actor.role() == UserRole.OWNER;
        if(!allowed) throw ApiException.localizedForbidden("OWNER_REQUIRED","error.session.owner_required");
        if(minutes<5 || minutes>43200) throw ApiException.localizedConflict("INVALID_SESSION_DURATION","error.session.invalid_duration");
        db.execute("update security_settings set session_max_minutes=?,updated_at=now() where id=1",minutes);
        audit.record(actor.id(),"SESSION_POLICY_CHANGED","SECURITY","sessions",null,null,null,null,"SUCCEEDED","{}");
        return minutes;
    }
    // 绝对有效期从创建时间计算；撤销截止时间可以进一步缩短它。
    // Absolute lifetime starts at session creation; a revocation deadline may shorten it further.
    public Status status(HttpSession session) {
        long expiresAt=session.getCreationTime()+maxMinutes()*60_000L;
        var pending=db.fetchOne("select r.revoke_at from session_revocation r join spring_session s on s.primary_id=r.session_primary_id where s.session_id=?",session.getId());
        if(pending!=null) expiresAt=Math.min(expiresAt,pending.get(0,Long.class));
        return new Status(expiresAt, pending!=null, System.currentTimeMillis());
    }
    public List<ActiveSession> active(String currentId) {
        long now=System.currentTimeMillis(); long maxAge=maxMinutes()*60_000L;
        return db.fetch("""
                select s.primary_id, s.session_id, s.creation_time, s.last_access_time, s.expiry_time, r.revoke_at,
                       u.id as user_id, u.username as user_username, u.display_name as user_display_name, u.role as user_role
                  from spring_session s
                  join app_users u on lower(u.username) = lower(s.principal_name)
                  left join session_revocation r on r.session_primary_id = s.primary_id
                 where s.principal_name is not null and s.expiry_time > ? and s.creation_time + ? > ?
                   and (r.revoke_at is null or r.revoke_at > ?)
                 order by s.last_access_time desc
                """, now, maxAge, now, now).stream().map(r -> {
            long expires=Math.min(r.get("expiry_time",Long.class),r.get("creation_time",Long.class)+maxAge);
            Long revoke=r.get("revoke_at",Long.class);
            if(revoke!=null) expires=Math.min(expires,revoke);
            return new ActiveSession(
                    r.get("primary_id",String.class).trim(),
                    r.get("user_id",java.util.UUID.class).toString(),
                    r.get("user_username",String.class),
                    r.get("user_display_name",String.class),
                    r.get("user_role",String.class),
                    Instant.ofEpochMilli(r.get("creation_time",Long.class)),
                    Instant.ofEpochMilli(r.get("last_access_time",Long.class)),
                    Instant.ofEpochMilli(expires),
                    r.get("session_id",String.class).trim().equals(currentId),
                    revoke!=null);
        }).toList();
    }
    // 仅为现存会话设置短暂保存窗口，不撤销之后新建的登录会话。
    // Existing sessions get a short save window; a later login is never revoked.
    @Transactional
    public void requestRevocation(String username) {
        db.execute("insert into session_revocation(session_primary_id,revoke_at) select primary_id,? from spring_session where principal_name=? on conflict(session_primary_id) do nothing",System.currentTimeMillis()+30_000,username);
    }
    public record Status(long expiresAt,boolean revocationRequested,long serverTime) {}
    public record ActiveSession(String id,String userId,String username,String displayName,String role,Instant createdAt,Instant lastAccessAt,Instant expiresAt,boolean current,boolean ending) {}
}
