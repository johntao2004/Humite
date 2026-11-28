package com.elexvx.humite.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRepository;
import com.elexvx.humite.users.UserRole;
import java.security.Principal;
import java.sql.DriverManager;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import org.flywaydb.core.Flyway;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.TransactionAwareDataSourceProxy;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;

@EnabledIfEnvironmentVariable(named = "HUMITE_NATIVE_TEST_URL", matches = ".+")
class LoginTwoFactorNativePersistenceTest {
    private String schema;
    private String url;
    private String user;
    private String password;
    private DSLContext db;
    private UserRepository users;
    private RolePermissionService permissions;
    private AuditService audit;
    private PasswordEncoder encoder;
    private TransactionInterceptor txAdvice;
    private TwoFactorService service;
    private TwoFactorCrypto crypto;
    private HumiteUser memberUser;
    private final Principal owner = () -> "owner";
    private final Principal admin = () -> "admin";
    private final Principal member = () -> "member";
    private final AtomicLong millis = new AtomicLong(Instant.parse("2026-11-25T12:00:00Z").toEpochMilli());
    private final Clock clock = new Clock() {
        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return Instant.ofEpochMilli(millis.get());
        }
    };

    @BeforeEach
    void setup() {
        url = System.getenv("HUMITE_NATIVE_TEST_URL");
        user = System.getenv("HUMITE_NATIVE_TEST_USER");
        password = System.getenv("HUMITE_NATIVE_TEST_PASSWORD");
        schema = "humite_l2fa_" + UUID.randomUUID().toString().replace("-", "");
        Flyway.configure().dataSource(url, user, password).schemas(schema).defaultSchema(schema).load().migrate();
        var source = new DriverManagerDataSource(url + (url.contains("?") ? "&" : "?") + "currentSchema=" + schema, user, password);
        db = DSL.using(new TransactionAwareDataSourceProxy(source), SQLDialect.POSTGRES);
        users = new UserRepository(db);
        audit = new AuditService(db);
        permissions = new RolePermissionService(db, users, audit);
        users.create("owner", "Owner", "password", UserRole.OWNER, false);
        users.create("admin", "Admin", "password", UserRole.ADMIN, false);
        memberUser = users.create("member", "Member", "password", UserRole.MEMBER, false);
        encoder = new PasswordEncoder() {
            @Override
            public String encode(CharSequence raw) {
                return raw.toString();
            }

            @Override
            public boolean matches(CharSequence raw, String encoded) {
                return raw.toString().equals(encoded);
            }
        };
        crypto = new TwoFactorCrypto("native-login-2fa-key");
        txAdvice = new TransactionInterceptor(new DataSourceTransactionManager(source), new AnnotationTransactionAttributeSource());
        service = proxyService(crypto);
    }

    @AfterEach
    void cleanup() throws Exception {
        if (schema != null) {
            try (var conn = DriverManager.getConnection(url, user, password)) {
                conn.createStatement().execute("drop schema if exists " + schema + " cascade");
            }
        }
    }

    private TwoFactorService proxyService(TwoFactorCrypto activeCrypto) {
        var target = new TwoFactorService(db, users, permissions, encoder, activeCrypto, audit, clock);
        var proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        proxy.addAdvice(txAdvice);
        return (TwoFactorService) proxy.getProxy();
    }

    private void expectError(String code, Runnable work) {
        assertThatThrownBy(work::run)
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.code()).isEqualTo(code));
    }

    @Test
    void loginTwoFactorPolicyDefaultsOwnerGuardUnconfiguredCheckOptimisticRevisionAndAudit() {
        var initial = service.loginPolicy();
        assertThat(initial.enabled()).isFalse();
        assertThat(initial.configured()).isTrue();
        assertThat(initial.revision()).isZero();
        assertThat(service.isLoginTwoFactorEnabled()).isFalse();

        expectError("OWNER_REQUIRED", () -> service.saveLoginPolicy(true, 0L, admin));
        expectError("OWNER_REQUIRED", () -> service.saveLoginPolicy(true, 0L, member));

        var unconfigured = proxyService(new TwoFactorCrypto(""));
        expectError("TWO_FACTOR_UNCONFIGURED", () -> unconfigured.saveLoginPolicy(true, 0L, owner));

        var enabled = service.saveLoginPolicy(true, 0L, owner);
        assertThat(enabled.enabled()).isTrue();
        assertThat(enabled.revision()).isEqualTo(1L);
        assertThat(service.isLoginTwoFactorEnabled()).isTrue();
        assertThat(service.status(member, new MockHttpSession()).loginTwoFactorEnabled()).isTrue();

        expectError("LOGIN_TWO_FACTOR_POLICY_CONFLICT", () -> service.saveLoginPolicy(false, 0L, owner));

        var disabled = service.saveLoginPolicy(false, null, owner);
        assertThat(disabled.enabled()).isFalse();
        assertThat(disabled.revision()).isEqualTo(2L);
        assertThat(db.fetchOne("select count(*) from audit_events where event_type = 'LOGIN_TWO_FACTOR_POLICY_CHANGED'").get(0, Integer.class)).isEqualTo(2);
    }

    @Test
    void pendingLoginEnrollmentAndVerifyPersistReplayLockoutAndConcurrentSafety() throws Exception {
        assertThat(service.isBound(memberUser.id())).isFalse();
        var enrollment = service.beginForPendingLogin(memberUser);
        String firstCode = Totp.code(enrollment.secret(), millis.get() / 30_000, 6);
        var bound = service.confirmForPendingLogin(UUID.fromString(enrollment.id()), firstCode, memberUser);

        assertThat(bound.recoveryCodes()).hasSize(10).doesNotHaveDuplicates();
        assertThat(service.isBound(memberUser.id())).isTrue();
        var row = db.fetchOne("select * from two_factor_credentials where user_id=?", memberUser.id());
        assertThat(row.get("secret_ciphertext", String.class)).isNotNull().doesNotContain(enrollment.secret());
        assertThat(row.get("pending_ciphertext")).isNull();
        assertThat(row.get("attempts", Integer.class)).isZero();
        assertThat(db.fetchOne("select count(*) from two_factor_recovery_codes where user_id=?", memberUser.id()).get(0, Integer.class)).isEqualTo(10);

        // Already bound cannot re-enroll during pending login
        expectError("TWO_FACTOR_ALREADY_BOUND", () -> service.beginForPendingLogin(memberUser));

        // TOTP replay of enrollment step is rejected; next step succeeds once under 2-thread FOR UPDATE race
        expectError("TWO_FACTOR_INVALID", () -> service.verifyForLogin(memberUser.id(), firstCode, false));
        millis.addAndGet(30_000);
        String nextCode = Totp.code(enrollment.secret(), millis.get() / 30_000, 6);
        try (var pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            Callable<Boolean> attempt = () -> {
                start.await();
                try {
                    service.verifyForLogin(memberUser.id(), nextCode, false);
                    return true;
                } catch (ApiException e) {
                    assertThat(e.code()).isEqualTo("TWO_FACTOR_INVALID");
                    return false;
                }
            };
            var first = pool.submit(attempt);
            var second = pool.submit(attempt);
            start.countDown();
            assertThat(List.of(first.get(), second.get())).containsExactlyInAnyOrder(true, false);
        }

        // Single-use recovery code works once and is deleted
        String rec = bound.recoveryCodes().getFirst();
        service.verifyForLogin(memberUser.id(), rec, true);
        expectError("TWO_FACTOR_INVALID", () -> service.verifyForLogin(memberUser.id(), rec, true));

        // DB-persisted 8-attempt rate limiting survives across transactions and resets after 5 min
        millis.addAndGet(301_000);
        for (int i = 0; i < 8; i++) {
            expectError("TWO_FACTOR_INVALID", () -> service.verifyForLogin(memberUser.id(), "000000", false));
        }
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?", memberUser.id()).get(0, Integer.class)).isEqualTo(8);
        expectError("TWO_FACTOR_RATE_LIMITED", () -> service.verifyForLogin(memberUser.id(), "000000", false));
        millis.addAndGet(301_000);
        millis.addAndGet(30_000);
        String afterCooldown = Totp.code(enrollment.secret(), millis.get() / 30_000, 6);
        service.verifyForLogin(memberUser.id(), afterCooldown, false);
        assertThat(db.fetchOne("select attempts from two_factor_credentials where user_id=?", memberUser.id()).get(0, Integer.class)).isZero();
    }

    @Test
    void concurrentVerifyRecoveryCodeConfirmPendingLoginAndSaveLoginPolicySerializeCorrectly() throws Exception {
        var enrollment = service.beginForPendingLogin(memberUser);
        UUID enrollmentId = UUID.fromString(enrollment.id());
        String enrollCode = Totp.code(enrollment.secret(), millis.get() / 30_000, 6);

        // Concurrent confirmForPendingLogin with same enrollment ID & TOTP -> 1 succeeds, 1 throws TWO_FACTOR_ALREADY_BOUND
        List<String> recoveryCodes;
        try (var pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            Callable<List<String>> confirmTask = () -> {
                start.await();
                try {
                    return service.confirmForPendingLogin(enrollmentId, enrollCode, memberUser).recoveryCodes();
                } catch (ApiException e) {
                    assertThat(e.code()).isEqualTo("TWO_FACTOR_ALREADY_BOUND");
                    return null;
                }
            };
            var a = pool.submit(confirmTask);
            var b = pool.submit(confirmTask);
            start.countDown();
            var results = List.of(java.util.Optional.ofNullable(a.get()), java.util.Optional.ofNullable(b.get()));
            var successes = results.stream().filter(java.util.Optional::isPresent).map(java.util.Optional::get).toList();
            assertThat(successes).hasSize(1);
            recoveryCodes = successes.getFirst();
        }

        // Concurrent verifyForLogin with same recovery code -> 1 succeeds, 1 throws TWO_FACTOR_INVALID
        String sharedRecoveryCode = recoveryCodes.getFirst();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            Callable<Boolean> verifyTask = () -> {
                start.await();
                try {
                    service.verifyForLogin(memberUser.id(), sharedRecoveryCode, true);
                    return true;
                } catch (ApiException e) {
                    assertThat(e.code()).isEqualTo("TWO_FACTOR_INVALID");
                    return false;
                }
            };
            var a = pool.submit(verifyTask);
            var b = pool.submit(verifyTask);
            start.countDown();
            assertThat(List.of(a.get(), b.get())).containsExactlyInAnyOrder(true, false);
        }
        assertThat(db.fetchOne("select count(*) from two_factor_recovery_codes where user_id=?", memberUser.id()).get(0, Integer.class)).isEqualTo(9);

        // Concurrent saveLoginPolicy with same revision -> 1 succeeds, 1 throws LOGIN_TWO_FACTOR_POLICY_CONFLICT
        long currentRevision = service.loginPolicy().revision();
        try (var pool = Executors.newFixedThreadPool(2)) {
            var start = new CountDownLatch(1);
            Callable<Boolean> policyTask = () -> {
                start.await();
                try {
                    service.saveLoginPolicy(true, currentRevision, owner);
                    return true;
                } catch (ApiException e) {
                    assertThat(e.code()).isEqualTo("LOGIN_TWO_FACTOR_POLICY_CONFLICT");
                    return false;
                }
            };
            var a = pool.submit(policyTask);
            var b = pool.submit(policyTask);
            start.countDown();
            assertThat(List.of(a.get(), b.get())).containsExactlyInAnyOrder(true, false);
        }
        assertThat(service.loginPolicy().revision()).isEqualTo(currentRevision + 1);
    }
}
