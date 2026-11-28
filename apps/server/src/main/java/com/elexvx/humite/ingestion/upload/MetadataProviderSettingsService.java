package com.elexvx.humite.ingestion.upload;

import static com.elexvx.humite.ingestion.upload.BookUploadModels.MetadataSource;

import com.elexvx.humite.audit.AuditService;
import com.elexvx.humite.auth.RolePermissionService;
import com.elexvx.humite.common.ApiException;
import com.elexvx.humite.common.HumiteMessages;
import com.elexvx.humite.config.HumiteProperties;
import com.elexvx.humite.users.HumiteUser;
import com.elexvx.humite.users.UserRole;
import java.security.Principal;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
// Combines fixed source definitions, deployment availability and persisted enablement.
public class MetadataProviderSettingsService {
    private static final List<ProviderDefinition> PROVIDERS = List.of(
            new ProviderDefinition(
                    "OPEN_LIBRARY",
                    "Open Library",
                    "ingestion.metadata_provider.open_library.description",
                    "https://openlibrary.org/"),
            new ProviderDefinition(
                    "WIKIDATA",
                    "Wikidata",
                    "ingestion.metadata_provider.wikidata.description",
                    "https://www.wikidata.org/"));
    private static final Set<String> PROVIDER_IDS = PROVIDERS.stream().map(ProviderDefinition::id).collect(java.util.stream.Collectors.toUnmodifiableSet());

    private final HumiteProperties properties;
    private final MetadataProviderSettingsRepository repository;
    private final RolePermissionService permissions;
    private final AuditService audit;
    private final HumiteMessages messages;

    public MetadataProviderSettingsService(HumiteProperties properties, MetadataProviderSettingsRepository repository,
                                           RolePermissionService permissions, AuditService audit) {
        this(properties, repository, permissions, audit, (HumiteMessages) null);
    }

    @Autowired
    public MetadataProviderSettingsService(HumiteProperties properties, MetadataProviderSettingsRepository repository,
                                           RolePermissionService permissions, AuditService audit,
                                           ObjectProvider<HumiteMessages> messagesProvider) {
        this(properties, repository, permissions, audit,
                messagesProvider == null ? null : messagesProvider.getIfAvailable());
    }

    private MetadataProviderSettingsService(HumiteProperties properties, MetadataProviderSettingsRepository repository,
                                            RolePermissionService permissions, AuditService audit,
                                            HumiteMessages messages) {
        this.properties = properties;
        this.repository = repository;
        this.permissions = permissions;
        this.audit = audit;
        this.messages = messages == null ? HumiteMessages.defaultInstance() : messages;
    }

    public MetadataProviderSettingsView view(Principal principal) {
        authorize(principal, "settings.metadata.view");
        Map<String, Boolean> stored = repository.findEnabled();
        return view(stored);
    }

    @Transactional
    public MetadataProviderSettingsView update(List<ProviderSettingInput> requested, Principal principal) {
        HumiteUser actor = authorize(principal, "settings.metadata.edit");
        if (requested == null || requested.isEmpty() || requested.size() > PROVIDERS.size()) {
            throw ApiException.localizedBadRequest(
                    "METADATA_PROVIDER_SETTINGS_INVALID", "error.metadata_provider.settings_invalid");
        }

        Map<String, Boolean> seen = new LinkedHashMap<>();
        List<MetadataProviderSettingsRepository.ProviderSetting> changes = new ArrayList<>();
        for (ProviderSettingInput setting : requested) {
            String id = setting == null || setting.id() == null ? "" : setting.id().strip();
            if (!PROVIDER_IDS.contains(id)) {
                throw ApiException.localizedBadRequest(
                        "METADATA_PROVIDER_UNKNOWN", "error.metadata_provider.unknown");
            }
            if (setting.enabled() == null || seen.putIfAbsent(id, setting.enabled()) != null) {
                throw ApiException.localizedBadRequest(
                        "METADATA_PROVIDER_DUPLICATE", "error.metadata_provider.duplicate");
            }
            changes.add(new MetadataProviderSettingsRepository.ProviderSetting(id, setting.enabled()));
        }

        repository.save(changes, actor.id());
        audit.record(actor.id(), "METADATA_PROVIDER_SETTINGS_CHANGED", "METADATA_PROVIDER_SETTINGS", "1",
                null, null, null, null, "SUCCEEDED", auditDetail(changes));
        return view(repository.findEnabled());
    }

    /** Returns the effective state used by metadata matching. */
    public boolean isEnabled(MetadataSource source) {
        if (source == null) return false;
        String id = switch (source) {
            case OPEN_LIBRARY -> "OPEN_LIBRARY";
            case WIKIDATA -> "WIKIDATA";
            default -> null;
        };
        if (id == null) return false;
        return enabled(repository.findEnabled(), id);
    }

    private HumiteUser authorize(Principal principal, String permission) {
        HumiteUser actor = permissions.actor(principal);
        if (actor.role() != UserRole.OWNER && actor.role() != UserRole.ADMIN) {
            throw ApiException.localizedForbidden(
                    "ACCESS_DENIED", "error.metadata_provider.admin_required");
        }
        permissions.require(principal, permission);
        return actor;
    }

    private MetadataProviderSettingsView view(Map<String, Boolean> stored) {
        List<MetadataProviderView> result = PROVIDERS.stream().map(provider -> new MetadataProviderView(
                provider.id(),
                provider.label(),
                enabled(stored, provider.id()),
                true,
                messages.get(provider.descriptionKey()),
                provider.homepage())).toList();
        return new MetadataProviderSettingsView(result);
    }

    private boolean enabled(Map<String, Boolean> stored, String id) {
        if (stored.containsKey(id)) return Boolean.TRUE.equals(stored.get(id));
        return switch (id) {
            case "OPEN_LIBRARY" -> properties.metadataProviders().openLibraryEnabled();
            case "WIKIDATA" -> false;
            default -> false;
        };
    }

    private String auditDetail(List<MetadataProviderSettingsRepository.ProviderSetting> changes) {
        String entries = changes.stream().map(setting -> "{\"id\":\"" + setting.providerId()
                + "\",\"enabled\":" + setting.enabled() + "}").collect(java.util.stream.Collectors.joining(","));
        return "{\"providers\":[" + entries + "]}";
    }

    public record ProviderSettingInput(String id, Boolean enabled) {}
    public record MetadataProviderView(String id, String label, boolean enabled, boolean available,
                                       String description, String homepage) {}
    public record MetadataProviderSettingsView(List<MetadataProviderView> providers) {}

    private record ProviderDefinition(String id, String label, String descriptionKey, String homepage) {}
}
