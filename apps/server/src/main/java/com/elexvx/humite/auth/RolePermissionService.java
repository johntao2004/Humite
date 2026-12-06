package com.elexvx.humite.auth;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.users.*;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import java.security.Principal;
import java.util.*;
import org.jooq.DSLContext;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Authoritative role grants. Object ownership, private reading data and NAS checks remain mandatory. */
@Service
public class RolePermissionService {
    public record Definition(
            String code,
            String groupKey,
            String group,
            String label,
            String kind,
            List<UserRole> roles,
            List<String> requires) {
        public Definition(
                String code,
                String group,
                String label,
                String kind,
                List<UserRole> roles,
                List<String> requires) {
            this(code, null, group, label, kind, roles, requires);
        }
    }

    public record Policy(long revision, Map<UserRole, Set<String>> grants, List<Definition> definitions) {
        public Policy {
            definitions = definitions == null ? List.of() : List.copyOf(definitions);
        }

        public Policy(long revision, Map<UserRole, Set<String>> grants) {
            this(revision, grants, List.of());
        }
    }

    public record Snapshot(UserRole role, long revision, Set<String> grants) {}
    private final DSLContext dsl;
    private final UserRepository users;
    private final AuditService audit;
    private final HumiteMessages messages;
    private final ObjectMapper json = new ObjectMapper();
    private final List<Definition> definitions;

    public RolePermissionService(DSLContext dsl, UserRepository users, AuditService audit) {
        this(dsl, users, audit, (HumiteMessages) null);
    }

    @Autowired
    public RolePermissionService(
            DSLContext dsl,
            UserRepository users,
            AuditService audit,
            ObjectProvider<HumiteMessages> messagesProvider) {
        this(dsl, users, audit, messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    RolePermissionService(DSLContext dsl, UserRepository users, AuditService audit, HumiteMessages messages) {
        this.dsl = dsl;
        this.users = users;
        this.audit = audit;
        this.messages = messages != null ? messages : HumiteMessages.defaultInstance();
        try (var stream = new ClassPathResource("role-permissions.json").getInputStream()) {
            definitions = List.copyOf(json.readValue(stream, new TypeReference<List<Definition>>() {}));
        } catch (Exception e) { throw new IllegalStateException("Cannot load permission catalog", e); }
    }

    public List<Definition> definitions() { return definitions(messages.currentLocale()); }

    public List<Definition> definitions(Locale locale) {
        return definitions.stream()
                .map(d -> new Definition(
                        d.code(),
                        d.groupKey(),
                        resolveGroup(locale, d),
                        resolveLabel(locale, d),
                        d.kind(),
                        d.roles(),
                        d.requires()))
                .toList();
    }

    public Set<String> defaults(UserRole role) {
        var result = new LinkedHashSet<String>();
        definitions.stream().filter(d -> d.roles().contains(role)).forEach(d -> result.add(d.code()));
        return result;
    }

    public Policy policy() { return policy(messages.currentLocale()); }

    public Policy policy(Locale locale) {
        var row = dsl.fetchOne("select revision, grants::text as grants from role_permission_policy where id = 1");
        try {
            var stored = json.readTree(row.get("grants", String.class));
            int modelVersion = stored.has("_permissionModelVersion") ? stored.get("_permissionModelVersion").asInt() : 0;
            boolean versioned = modelVersion > 0;
            var storedGrants = stored.has("grants") ? stored.get("grants") : stored;
            var allCodes = defaults(UserRole.OWNER);
            var grants = new EnumMap<UserRole, Set<String>>(UserRole.class);
            for (var role : UserRole.values()) {
                var configured = storedGrants.get(role.name());
                final Set<String> allowed;
                if (role == UserRole.OWNER) {
                    allowed = new LinkedHashSet<>(allCodes);
                } else if (configured != null && configured.isArray()) {
                    var configuredCodes = new LinkedHashSet<String>();
                    configured.forEach(value -> { if (value.isTextual()) configuredCodes.add(value.asText()); });
                    allowed = new LinkedHashSet<>(allCodes);
                    allowed.retainAll(configuredCodes);
                } else {
                    allowed = defaults(role);
                }
                // Old policies have no model marker. Preserve their former catalog/search and download access
                // exactly once; after the next save, omitted new codes mean intentionally disabled.
                if (!versioned && role != UserRole.OWNER && role != UserRole.GUEST) {
                    if (allowed.contains("library.view")) allowed.add("library.query");
                    if (allowed.contains("reader.read")) allowed.add("library.download");
                }
                // New page scopes retain their former parent access when loading an unversioned or v2 policy.
                // Once saved as v3, omissions represent intentional revocations.
                if (modelVersion < 3 && role != UserRole.OWNER && role != UserRole.GUEST) {
                    inherit(allowed, "library.details.view", "library.view");
                    inherit(allowed, "library.search.view", "library.query");
                    inherit(allowed, "booklists.details.view", "booklists.view");
                    inherit(allowed, "articles.read", "articles.view");
                    inherit(allowed, "articles.collections.view", "articles.view");
                    inherit(allowed, "articles.collections.details.view", "articles.view");
                    inherit(allowed, "notes.books.view", "notes.view");
                    inherit(allowed, "notes.articles.view", "notes.view");
                    inherit(allowed, "notes.posts.view", "notes.view");
                    inherit(allowed, "settings.metadata.view", "settings.ai.view");
                    inherit(allowed, "settings.metadata.edit", "settings.ai.edit");
                }
                if (modelVersion < 4 && role != UserRole.OWNER && role != UserRole.GUEST && allowed.contains("articles.read")) {
                    allowed.add("articles.annotate");
                }
                if (modelVersion < 4 && role != UserRole.OWNER && role != UserRole.GUEST && allowed.contains("vault.use")) {
                    allowed.addAll(Set.of("vault.read", "vault.upload", "vault.delete"));
                }
                if (modelVersion < 5 && role == UserRole.ADMIN) {
                    allowed.addAll(Set.of("settings.updates.view", "settings.updates.manage"));
                }
                if (modelVersion < 6 && role == UserRole.MEMBER && allowed.contains("library.view")) {
                    allowed.add("library.upload");
                }
                // Never allow a stale/invalid persisted action without its prerequisites.
                boolean changed;
                do { changed = allowed.removeIf(code -> !allowed.containsAll(definition(code).requires())); } while (changed);
                grants.put(role, Set.copyOf(allowed));
            }
            return new Policy(row.get("revision", Long.class), grants, definitions(locale));
        } catch (Exception e) { throw new IllegalStateException("Cannot load permission policy", e); }
    }

    private String resolveGroup(Locale locale, Definition d) {
        if (d.groupKey() == null || d.groupKey().isBlank()) {
            return d.group();
        }
        return resolveMessage(locale, "permission.group." + d.groupKey(), d.group());
    }

    private String resolveLabel(Locale locale, Definition d) {
        return resolveMessage(locale, "permission.action." + d.code(), d.label());
    }

    private String resolveMessage(Locale locale, String key, String fallback) {
        String resolved = messages.get(locale, key);
        return key.equals(resolved) ? fallback : resolved;
    }

    private Definition definition(String code) { return definitions.stream().filter(d -> d.code().equals(code)).findFirst().orElseThrow(); }
    private void inherit(Set<String> allowed, String child, String parent) {
        if (allowed.contains(parent)) allowed.add(child);
    }
    public Snapshot snapshot(Principal principal) {
        var policy = policy();
        if (principal == null) {
            return new Snapshot(UserRole.GUEST, policy.revision(), policy.grants().get(UserRole.GUEST));
        }
        var user = actor(principal);
        return new Snapshot(user.role(), policy.revision(), policy.grants().get(user.role()));
    }
    public HumiteUser actor(Principal principal) {
        if (principal == null) throw ApiException.localizedForbidden("ACCESS_DENIED", "error.roles.access_denied");
        return users.findByUsername(principal.getName()).filter(u -> u.status() == UserStatus.ACTIVE)
            .orElseThrow(() -> ApiException.localizedForbidden("ACCESS_DENIED", "error.roles.access_denied"));
    }
    public void require(Principal principal, String code) {
        if (!snapshot(principal).grants().contains(code)) throw ApiException.localizedForbidden("PERMISSION_DENIED", "error.security.permission_denied");
    }
    @Transactional
    public Policy update(Policy input, Principal principal) {
        var actor = actor(principal);
        if (actor.role() != UserRole.OWNER && !snapshot(principal).grants().contains("roles.manage")) {
            throw ApiException.localizedForbidden("OWNER_REQUIRED", "error.roles.owner_required");
        }
        if (input.grants() == null || !input.grants().keySet().equals(Set.of(UserRole.ADMIN, UserRole.MEMBER, UserRole.GUEST)))
            throw ApiException.localizedBadRequest("INVALID_ROLE_POLICY", "error.roles.invalid_policy");
        var allCodes = defaults(UserRole.OWNER);
        for (var entry : input.grants().entrySet()) {
            if (entry.getValue() == null || !allCodes.containsAll(entry.getValue()))
                throw ApiException.localizedBadRequest("INVALID_ROLE_POLICY", "error.roles.invalid_policy");
            for (var code : entry.getValue()) if (!entry.getValue().containsAll(definition(code).requires()))
                throw ApiException.localizedBadRequest("PERMISSION_DEPENDENCY", "error.roles.dependency_required");
        }
        try {
            var envelope = new LinkedHashMap<String, Object>();
            envelope.put("_permissionModelVersion", 7);
            envelope.put("grants", input.grants());
            int changed = dsl.execute("update role_permission_policy set grants = ?::jsonb, revision = revision + 1, updated_by = ?, updated_at = now() where id = 1 and revision = ?",
                json.writeValueAsString(envelope), actor.id(), input.revision());
            if (changed != 1) throw ApiException.localizedConflict("ROLE_POLICY_CONFLICT", "error.roles.policy_conflict");
            audit.record(actor.id(), "ROLE_PERMISSIONS_UPDATED", "ROLE_POLICY", "1", null, null, null, null, "SUCCEEDED", json.writeValueAsString(input.grants()));
            return policy();
        } catch (tools.jackson.core.JacksonException e) { throw new IllegalStateException(e); }
    }
}
