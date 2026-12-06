package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.*;
import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.*;
import java.sql.*;
import java.time.*;
import java.util.*;
import java.security.Principal;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import org.flywaydb.core.Flyway;
import org.jooq.impl.DSL;
import org.jooq.SQLDialect;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.mockito.Mockito;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.*;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

@EnabledIfEnvironmentVariable(named="HUMITE_NATIVE_TEST_URL",matches=".+")
class TwoFactorNativePersistenceTest {
    String schema,url,user,password; org.jooq.DSLContext db; TwoFactorService service;
    UserRepository users; RolePermissionService permissions; AuditService audit; TwoFactorCrypto crypto;
    RecoveryService recoveryService; AtomicBoolean mailEnabled = new AtomicBoolean(false);
    Principal owner=()->"owner", member=()->"member", admin=()->"admin";
    UUID memberId; AtomicLong millis=new AtomicLong(Instant.parse("2026-10-22T12:00:00Z").toEpochMilli());
    Clock clock=new Clock() { public ZoneId getZone(){return ZoneOffset.UTC;} public Clock withZone(ZoneId zone){return this;} public Instant instant(){return Instant.ofEpochMilli(millis.get());} };
    @BeforeEach void setup() throws Exception {
        url=System.getenv("HUMITE_NATIVE_TEST_URL");user=System.getenv("HUMITE_NATIVE_TEST_USER");password=System.getenv("HUMITE_NATIVE_TEST_PASSWORD");
        schema="humite_2fa_"+UUID.randomUUID().toString().replace("-","");
        Flyway.configure().dataSource(url,user,password).schemas(schema).defaultSchema(schema).load().migrate();
        var source=new DriverManagerDataSource(url+(url.contains("?")?"&":"?")+"currentSchema="+schema,user,password);
        db=DSL.using(new TransactionAwareDataSourceProxy(source),SQLDialect.POSTGRES);
        users=new UserRepository(db);audit=new AuditService(db);permissions=new RolePermissionService(db,users,audit);
        users.create("owner","站点所有者","password",UserRole.OWNER,false);users.create("admin","管理员","password",UserRole.ADMIN,false);
        memberId=users.create("member","成员","password",UserRole.MEMBER,false).id();
        PasswordEncoder encoder=new PasswordEncoder() { public String encode(CharSequence raw){return raw.toString();} public boolean matches(CharSequence raw,String encoded){return raw.toString().equals(encoded);} };
        crypto=new TwoFactorCrypto("native-test-key");
        var txAdvice=new TransactionInterceptor(new DataSourceTransactionManager(source),new AnnotationTransactionAttributeSource());
        var target=new TwoFactorService(db,users,permissions,encoder,crypto,audit,clock);
        var proxy=new ProxyFactory(target);proxy.setProxyTargetClass(true);
        proxy.addAdvice(txAdvice);
        service=(TwoFactorService)proxy.getProxy();
        var mail=Mockito.mock(MailService.class);
        Mockito.when(mail.settings()).thenAnswer(inv->new MailService.Settings(mailEnabled.get(),"smtp.example.com",587,"TLS","","","bot@example.com","https://humite.example.com",false));
        var recTarget=new RecoveryService(db,users,encoder,mail,audit,new PasswordPolicyService(db,users,audit),null,null,service,crypto);
        var recProxy=new ProxyFactory(recTarget);recProxy.setProxyTargetClass(true);recProxy.addAdvice(txAdvice);
        recoveryService=(RecoveryService)recProxy.getProxy();
    }
    @AfterEach void cleanup() throws Exception {
        if(schema!=null) try(var c=DriverManager.getConnection(url,user,password)){c.createStatement().execute("drop schema if exists "+schema+" cascade");}
    }
    String code(TwoFactorService.Enrollment enrollment){return Totp.code(enrollment.secret(),millis.get()/30_000,6);}
    TwoFactorService.Bound bind(MockHttpSession session) {
        var e=service.begin("password",member);return service.confirm(UUID.fromString(e.id()),code(e),member,session);
    }
    void enable(){service.savePolicy(true,service.policy().revision(),owner);}
    void error(String code,Runnable work) {
        assertThatThrownBy(work::run).isInstanceOfSatisfying(ApiException.class,e->assertThat(e.code()).isEqualTo(code));
    }
    @Test void defaultOffOwnerOnlyPolicyAndSessionAndUserBoundAccess() {
        assertThat(service.policy().enabled()).isFalse(); error("VAULT_DISABLED",()->service.requireVaultAccess(member,new MockHttpSession()));
        error("OWNER_REQUIRED",()->service.savePolicy(true,0,admin)); enable();
        error("VAULT_POLICY_CONFLICT",()->service.savePolicy(false,0,owner));
        error("TWO_FACTOR_SETUP_REQUIRED",()->service.requireVaultAccess(member,new MockHttpSession()));
        var session=new MockHttpSession();bind(session);service.requireVaultAccess(member,session);
        error("TWO_FACTOR_REQUIRED",()->service.requireVaultAccess(member,new MockHttpSession()));
        assertThat(service.status(admin,session).verified()).isFalse();
        // Credential binding and policy changes never grant an owner an exemption.
        error("TWO_FACTOR_SETUP_REQUIRED",()->service.requireVaultAccess(owner,new MockHttpSession()));
        service.savePolicy(false,service.policy().revision(),owner);error("VAULT_DISABLED",()->service.requireVaultAccess(member,session));
        enable();error("TWO_FACTOR_REQUIRED",()->service.requireVaultAccess(member,session));
    }
    @Test void enrollmentExpiryPasswordAndSecretStorage() {
        enable();error("PASSWORD_INVALID",()->service.begin("wrong",member));
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?",memberId).get(0,Integer.class)).isEqualTo(1);
        var expired=service.begin("password",member);millis.addAndGet(601_000);
        error("TWO_FACTOR_ENROLLMENT_EXPIRED",()->service.confirm(UUID.fromString(expired.id()),code(expired),member,new MockHttpSession()));
        var fresh=service.begin("password",member);var codes=service.confirm(UUID.fromString(fresh.id()),code(fresh),member,new MockHttpSession()).recoveryCodes();
        var row=db.fetchOne("select * from two_factor_credentials where user_id=?",memberId);
        assertThat(row.get("secret_ciphertext",String.class)).doesNotContain(fresh.secret());assertThat(row.get("pending_ciphertext")).isNull();
        assertThat(codes).hasSize(10).doesNotHaveDuplicates();
        assertThat(db.fetch("select code_hash from two_factor_recovery_codes where user_id=?",memberId).toString()).doesNotContain(codes.getFirst());
        error("TWO_FACTOR_ENROLLMENT_EXPIRED",()->service.confirm(UUID.fromString(fresh.id()),code(fresh),member,new MockHttpSession()));
    }
    @Test void replayRecoveryLockExpiryAndRebindingRevokeAllSessionGrants() {
        enable();var session=new MockHttpSession();var bound=bind(session);
        service.lock(session);error("TWO_FACTOR_REQUIRED",()->service.requireVaultAccess(member,session));
        var first=bound.recoveryCodes().getFirst();service.verify(first,true,member,session);service.requireVaultAccess(member,session);
        error("TWO_FACTOR_INVALID",()->service.verify(first,true,member,new MockHttpSession()));
        millis.addAndGet(300_001);error("TWO_FACTOR_REQUIRED",()->service.requireVaultAccess(member,session));
        service.verify(bound.recoveryCodes().get(1),true,member,session);
        var other=new MockHttpSession();service.verify(bound.recoveryCodes().get(2),true,member,other);
        service.reset("password",bound.recoveryCodes().get(3),true,member,session);
        error("TWO_FACTOR_SETUP_REQUIRED",()->service.requireVaultAccess(member,other));
        bind(session);error("TWO_FACTOR_REQUIRED",()->service.requireVaultAccess(member,other));
    }
    @Test void onlyOneConcurrentVerificationCanConsumeTheSameTotp() throws Exception {
        enable();var enrollment=service.begin("password",member);service.confirm(UUID.fromString(enrollment.id()),code(enrollment),member,new MockHttpSession());
        // Binding already consumes its code; require the next step for another session.
        error("TWO_FACTOR_INVALID",()->service.verify(code(enrollment),false,member,new MockHttpSession()));
        millis.addAndGet(30_000);String next=code(enrollment);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CountDownLatch(1);Callable<Boolean> work=()->{start.await();try{service.verify(next,false,member,new MockHttpSession());return true;}catch(ApiException e){assertThat(e.code()).isEqualTo("TWO_FACTOR_INVALID");return false;}};
            var a=pool.submit(work);var b=pool.submit(work);start.countDown();
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(true,false);
        }
    }
    @Test void failedAttemptsPersistAcrossServiceCallsAndRecoverAfterWindow() {
        enable();var session=new MockHttpSession();bind(session);
        for(int i=0;i<8;i++) error("TWO_FACTOR_INVALID",()->service.verify("000000",true,member,session));
        error("TWO_FACTOR_RATE_LIMITED",()->service.verify("000000",true,member,session));
        millis.addAndGet(301_000);error("TWO_FACTOR_INVALID",()->service.verify("000000",true,member,session));
    }
    @Test void activeVisitCanRenewButLockedExpiredOrPolicyRevokedVisitsCannot() {
        enable();var session=new MockHttpSession();bind(session);
        millis.addAndGet(240_000);long before=service.status(member,session).expiresAt();
        assertThat(service.renew(member,session).expiresAt()).isGreaterThan(before);
        millis.addAndGet(120_000);service.requireVaultAccess(member,session);
        service.lock(session);error("TWO_FACTOR_REQUIRED",()->service.renew(member,session));
        verifyFreshCode(session);
        millis.addAndGet(300_001);error("TWO_FACTOR_REQUIRED",()->service.renew(member,session));
        verifyFreshCode(session);service.savePolicy(false,service.policy().revision(),owner);
        error("VAULT_DISABLED",()->service.renew(member,session));
    }
    @Test void accountTwoFactorWorksWithoutVaultPermissionOrVaultEnabledAndNeverGrantsVaultAccess() {
        var currentPolicy=permissions.policy();
        var grants=new EnumMap<UserRole,Set<String>>(UserRole.class);
        grants.put(UserRole.ADMIN,currentPolicy.grants().get(UserRole.ADMIN));
        var memberGrants=new LinkedHashSet<>(currentPolicy.grants().get(UserRole.MEMBER));
        memberGrants.removeIf(code->code.startsWith("vault."));
        grants.put(UserRole.MEMBER,Set.copyOf(memberGrants));
        grants.put(UserRole.GUEST,currentPolicy.grants().get(UserRole.GUEST));
        permissions.update(new RolePermissionService.Policy(currentPolicy.revision(),grants),owner);

        // Vault disabled + no vault.use grant: status, begin, confirm, reset all succeed
        var session=new MockHttpSession();
        var initialStatus=service.status(member,session);
        assertThat(initialStatus.enabled()).isFalse();
        assertThat(initialStatus.configured()).isTrue();
        assertThat(initialStatus.bound()).isFalse();
        assertThat(initialStatus.verified()).isFalse();
        assertThat(initialStatus.loginTwoFactorEnabled()).isFalse();

        var bound=bind(session);
        assertThat(bound.recoveryCodes()).hasSize(10);
        assertThat(session.getAttribute("humite.vault.twoFactor")).isNull();
        assertThat(service.status(member,session).bound()).isTrue();
        assertThat(service.status(member,session).verified()).isFalse();
        error("PERMISSION_DENIED",()->service.verify(bound.recoveryCodes().getFirst(),true,member,session));
        error("PERMISSION_DENIED",()->service.requireVaultAccess(member,session));

        // Even after vault_policy is enabled, member without vault.use cannot verify or get Vault grant
        enable();
        error("PERMISSION_DENIED",()->service.verify(bound.recoveryCodes().getFirst(),true,member,session));
        service.reset("password",bound.recoveryCodes().getFirst(),true,member,session);
        assertThat(service.status(member,session).bound()).isFalse();
    }
    @Test void emailLessTwoFactorPasswordResetPersistsAttemptsPreventsReplayAndRevokesSessions() {
        mailEnabled.set(false);
        var session=new MockHttpSession();
        var bound=bind(session);
        db.execute("insert into spring_session(primary_id,session_id,creation_time,last_access_time,max_inactive_interval,expiry_time,principal_name) values (?,?,?,?,?,?,?)",
                "p1","s1",1L,1L,1800,Long.MAX_VALUE,"member");
        db.execute("insert into recovery_tokens(token_hash,user_id,purpose,email,password_hash,expires_at) values (?,?,?,?,?,now()+interval '30 minutes')",
                "tokhash",memberId,"RESET","old@example.com","password");

        // Weak password does not consume recovery code, change password, or clear prior failed attempt count
        String recoveryCode=bound.recoveryCodes().getFirst();
        error("TWO_FACTOR_INVALID",()->recoveryService.resetWithTwoFactor("member","000000",false,"StrongPass!123"));
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?",memberId).get(0,Integer.class)).isEqualTo(1);
        error("PASSWORD_POLICY_VIOLATION",()->recoveryService.resetWithTwoFactor("member",recoveryCode,true,"short"));
        assertThat(users.findById(memberId).orElseThrow().passwordHash()).isEqualTo("password");
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?",memberId).get(0,Integer.class)).isEqualTo(2);

        // Valid recovery code resets password, revokes sessions, deletes recovery tokens, clears attempts, and consumes code
        recoveryService.resetWithTwoFactor("member",recoveryCode,true,"StrongPass!123");
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?",memberId).get(0,Integer.class)).isZero();
        assertThat(users.findById(memberId).orElseThrow().passwordHash()).isEqualTo("StrongPass!123");
        assertThat(db.fetchOne("select count(*) from spring_session where principal_name=?", "member").get(0, Integer.class)).isZero();
        assertThat(db.fetchOne("select count(*) from recovery_tokens where user_id=?", memberId).get(0, Integer.class)).isZero();
        assertThat(db.fetchOne("select count(*) from audit_events where event_type='PASSWORD_RESET' and actor_id=?", memberId).get(0, Integer.class)).isEqualTo(1);
        error("TWO_FACTOR_INVALID",()->recoveryService.resetWithTwoFactor("member",recoveryCode,true,"AnotherPass!123"));

        // TOTP reset works when mailEnabled=true ONLY if user has no recovery email; replay fails
        mailEnabled.set(true);
        millis.addAndGet(30_000);
        var row=db.fetchOne("select secret_ciphertext from two_factor_credentials where user_id=?",memberId);
        String secret=crypto.decrypt(memberId,row.get(0,String.class));
        String totp=Totp.code(secret,millis.get()/30_000,6);
        recoveryService.resetWithTwoFactor("member",totp,false,"NextStrong!123");
        error("TWO_FACTOR_INVALID",()->recoveryService.resetWithTwoFactor("member",totp,false,"ThirdStrong!123"));

        // If recovery email is bound while mailEnabled=true, 2FA reset is rejected
        db.execute("insert into recovery_mailboxes(user_id,email) values (?,?)",memberId,"member@example.com");
        millis.addAndGet(30_000);
        String nextTotp=Totp.code(secret,millis.get()/30_000,6);
        error("TWO_FACTOR_INVALID",()->recoveryService.resetWithTwoFactor("member",nextTotp,false,"BlockedPass!123"));

        // Rate limit persists across transactions when invalid codes are submitted without email
        db.execute("delete from recovery_mailboxes where user_id=?",memberId);
        millis.addAndGet(301_000);
        for(int i=0;i<8;i++) error("TWO_FACTOR_INVALID",()->recoveryService.resetWithTwoFactor("member","000000",false,"ValidPass!123"));
        error("TWO_FACTOR_RATE_LIMITED",()->recoveryService.resetWithTwoFactor("member",nextTotp,false,"ValidPass!123"));
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?",memberId).get(0,Integer.class)).isEqualTo(8);
    }
    @Test void onlyOneConcurrentPasswordResetCanConsumeSameRecoveryCodeOrTotp() throws Exception {
        mailEnabled.set(false);
        var bound=bind(new MockHttpSession());
        String recoveryCode=bound.recoveryCodes().getFirst();
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CountDownLatch(1);
            Callable<Boolean> work=()->{start.await();try{recoveryService.resetWithTwoFactor("member",recoveryCode,true,"ConcurrentRec!123");return true;}catch(ApiException e){assertThat(e.code()).isEqualTo("TWO_FACTOR_INVALID");return false;}};
            var a=pool.submit(work);var b=pool.submit(work);start.countDown();
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(true,false);
        }
        assertThat(db.fetchOne("select count(*) from two_factor_recovery_codes where user_id=?",memberId).get(0,Integer.class)).isEqualTo(9);

        var row=db.fetchOne("select secret_ciphertext from two_factor_credentials where user_id=?",memberId);
        String secret=crypto.decrypt(memberId,row.get(0,String.class));
        millis.addAndGet(30_000);
        String totp=Totp.code(secret,millis.get()/30_000,6);
        try(var pool=Executors.newFixedThreadPool(2)) {
            var start=new CountDownLatch(1);
            Callable<Boolean> work=()->{start.await();try{recoveryService.resetWithTwoFactor("member",totp,false,"ConcurrentTotp!123");return true;}catch(ApiException e){assertThat(e.code()).isEqualTo("TWO_FACTOR_INVALID");return false;}};
            var a=pool.submit(work);var b=pool.submit(work);start.countDown();
            assertThat(List.of(a.get(),b.get())).containsExactlyInAnyOrder(true,false);
        }
    }
    private void verifyFreshCode(MockHttpSession session) {
        // Native fixture obtains a fresh binding without changing existing data outside this isolated schema.
        var row=db.fetchOne("select secret_ciphertext from two_factor_credentials where user_id=?",memberId);
        String secret=new TwoFactorCrypto("native-test-key").decrypt(memberId,row.get(0,String.class));
        millis.addAndGet(30_000);String code=Totp.code(secret,millis.get()/30_000,6);
        service.verify(code,false,member,session);
    }
}
