package com.elexvx.humite.users;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import jakarta.validation.constraints.*;
import java.net.URI;
import org.jooq.DSLContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
// 持久化站点个性化设置并生成 robots 策略，校验站点 URL 只包含来源地址。
// Persists site personalization and generates robots policy, validating site URLs as origins only.
public class SiteSettingsService {
    private final DSLContext db;
    private final ObjectMapper json;
    private final UserRepository users;
    private final AuditService audit;
    private final RolePermissionService permissions;
    public SiteSettingsService(DSLContext db, ObjectMapper json, UserRepository users, AuditService audit) {
        this(db, json, users, audit, (RolePermissionService) null);
    }
    @Autowired
    public SiteSettingsService(DSLContext db, ObjectMapper json, UserRepository users, AuditService audit,
                               ObjectProvider<RolePermissionService> permissions) {
        this(db, json, users, audit, permissions == null ? null : permissions.getIfAvailable());
    }
    private SiteSettingsService(DSLContext db, ObjectMapper json, UserRepository users, AuditService audit, RolePermissionService permissions) {
        this.db=db; this.json=json; this.users=users; this.audit=audit; this.permissions=permissions;
    }
    public static final String DEFAULT_LANGUAGE = "zh-CN";

    public record Settings(@NotBlank @Size(max=80) String name, @NotNull @Size(max=120) String tagline,
        @NotNull @Size(max=500) String description, @NotNull @Size(max=250) String keywords,
        @NotNull @Size(max=255) String publicUrl, @NotNull Boolean allowIndexing, @NotNull Boolean virtualLibraryEnabled,
        @NotNull @Size(max=80) String icpNumber, @NotNull @Size(max=80) String policeNumber,
        @NotNull @Size(max=200) String copyright, @NotNull @Email @Size(max=254) String contactEmail,
        @Size(max=16) String defaultLanguage) {}
    public Settings current() {
        return normalize(json.readValue(db.fetchOne("select settings::text from site_settings where id=1").get(0,String.class),Settings.class));
    }
    static Settings normalize(Settings s) {
        var url=s.publicUrl().trim();
        if(!url.isEmpty()) {
            try {
                var uri=URI.create(url);
                if(!("https".equalsIgnoreCase(uri.getScheme())||"http".equalsIgnoreCase(uri.getScheme()))
                    ||uri.getHost()==null||uri.getUserInfo()!=null||uri.getQuery()!=null||uri.getFragment()!=null
                    ||!(uri.getPath().isEmpty()||"/".equals(uri.getPath()))) throw new IllegalArgumentException();
                url=uri.toString().replaceAll("/$","");
            } catch(IllegalArgumentException e) {throw ApiException.localizedBadRequest("INVALID_SITE_URL","error.site.invalid_url");}
        }
        String rawLanguage = s.defaultLanguage() == null ? "" : s.defaultLanguage().trim();
        String normalizedLanguage;
        if (rawLanguage.isEmpty()) {
            normalizedLanguage = DEFAULT_LANGUAGE;
        } else if ("zh-CN".equals(rawLanguage) || "en".equals(rawLanguage)) {
            normalizedLanguage = rawLanguage;
        } else {
            throw ApiException.localizedBadRequest("INVALID_SITE_LANGUAGE", "error.site.invalid_language");
        }
        return new Settings(s.name().trim(),s.tagline().trim(),s.description().trim(),s.keywords().trim(),url,
            s.allowIndexing(),s.virtualLibraryEnabled()==null||s.virtualLibraryEnabled(),
            s.icpNumber().trim(),s.policeNumber().trim(),s.copyright().trim(),s.contactEmail().trim(),
            normalizedLanguage);
    }
    @Transactional
    public Settings save(String username, Settings settings) {
        var actor=users.findByUsername(username).orElseThrow();
        boolean allowed = permissions != null
                ? permissions.snapshot(() -> username).grants().contains("settings.site.edit")
                : actor.role() == UserRole.OWNER;
        if(!allowed) throw ApiException.localizedForbidden("OWNER_REQUIRED","error.site.owner_required");
        var clean=normalize(settings);
        db.execute("update site_settings set settings=?::jsonb,updated_at=now() where id=1",json.writeValueAsString(clean));
        audit.record(actor.id(),"SITE_SETTINGS_CHANGED","SITE","site-settings",null,null,null,null,"SUCCEEDED","{}");
        return clean;
    }
    public String robots() {
        if(!current().allowIndexing()) return "User-agent: *\nDisallow: /\n";
        return "User-agent: *\nAllow: /\nDisallow: /api/\nDisallow: /settings\nDisallow: /admin/\nDisallow: /reader/\nDisallow: /vault\nDisallow: /annotations\nDisallow: /profile\nDisallow: /login\nDisallow: /setup\n";
    }
}
