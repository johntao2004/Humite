package com.elexvx.humite.users;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.elexvx.humite.audit.AuditService;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.jooq.DSLContext;
import org.jooq.SQLDialect;
import org.jooq.impl.DSL;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import tools.jackson.databind.ObjectMapper;

@EnabledIfEnvironmentVariable(named = "HUMITE_NATIVE_TEST_URL", matches = ".+")
class M1LocaleNativePersistenceTest {
    private Connection connection;
    private DSLContext db;
    private String schema;

    @BeforeEach
    void setup() throws Exception {
        String url = System.getenv("HUMITE_NATIVE_TEST_URL");
        String user = System.getenv("HUMITE_NATIVE_TEST_USER");
        String password = System.getenv("HUMITE_NATIVE_TEST_PASSWORD");
        connection = DriverManager.getConnection(url, user, password);
        schema = "humite_m1_locale_" + UUID.randomUUID().toString().replace("-", "");
        connection.createStatement().execute("create schema " + schema);
        Flyway.configure().dataSource(url, user, password).schemas(schema).defaultSchema(schema).load().migrate();
        connection.createStatement().execute("set search_path to " + schema + ",public");
        db = DSL.using(connection, SQLDialect.POSTGRES);
    }

    @AfterEach
    void cleanup() throws Exception {
        if (connection != null) {
            connection.createStatement().execute("set search_path to public");
            connection.createStatement().execute("drop schema " + schema + " cascade");
            connection.close();
        }
    }

    @Test
    void flywayV9CheckConstraintAndUserAndSiteLanguagePersistenceWorkEndToEnd() {
        var users = new UserRepository(db);
        var owner = users.create("owner", "Owner", "hash", UserRole.OWNER, false);
        assertThat(owner.preferredLanguage()).isNull();

        var updatedEn = users.updatePreferredLanguage(owner.id(), "en");
        assertThat(updatedEn.preferredLanguage()).isEqualTo("en");
        assertThat(users.findByUsername("owner")).get().extracting(HumiteUser::preferredLanguage).isEqualTo("en");

        var updatedZh = users.updatePreferredLanguage(owner.id(), "zh-CN");
        assertThat(updatedZh.preferredLanguage()).isEqualTo("zh-CN");

        var cleared = users.updatePreferredLanguage(owner.id(), null);
        assertThat(cleared.preferredLanguage()).isNull();

        // V9 CHECK constraint rejects unsupported language tags at the PostgreSQL layer.
        assertThatThrownBy(() -> db.execute(
                "update app_users set preferred_language = ? where id = ?", "fr", owner.id()))
                .hasCauseInstanceOf(SQLException.class);

        // SiteSettingsService defaults seeded V1 row (no defaultLanguage) to "zh-CN" and persists updates.
        var json = new ObjectMapper();
        var audit = mock(AuditService.class);
        var siteSettings = new SiteSettingsService(db, json, users, audit);
        var seeded = siteSettings.current();
        assertThat(seeded.defaultLanguage()).isEqualTo("zh-CN");

        var updatedSite = new SiteSettingsService.Settings(
                seeded.name(), seeded.tagline(), seeded.description(), seeded.keywords(),
                seeded.publicUrl(), seeded.allowIndexing(), seeded.virtualLibraryEnabled(),
                seeded.icpNumber(), seeded.policeNumber(), seeded.copyright(), seeded.contactEmail(),
                "en");
        siteSettings.save("owner", updatedSite);

        var reloaded = new SiteSettingsService(db, json, users, audit).current();
        assertThat(reloaded.defaultLanguage()).isEqualTo("en");
    }
}
