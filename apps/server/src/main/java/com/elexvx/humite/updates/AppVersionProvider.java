package com.elexvx.humite.updates;

import com.elexvx.humite.config.HumiteProperties;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.info.BuildProperties;
import org.springframework.stereotype.Component;

/**
 * Resolves the running Humite application version from config override, BuildProperties, manifest, or default.
 */
@Component
public class AppVersionProvider {
    private static final String FALLBACK_VERSION = "1.0.0";
    private static final int MAX_VERSION_LENGTH = 100;

    private final HumiteProperties properties;
    private final BuildProperties buildProperties;
    private final String manifestVersion;

    @Autowired
    public AppVersionProvider(HumiteProperties properties, ObjectProvider<BuildProperties> buildPropertiesProvider) {
        this(
                properties,
                buildPropertiesProvider == null ? null : buildPropertiesProvider.getIfAvailable(),
                readManifestVersion()
        );
    }

    AppVersionProvider(HumiteProperties properties, BuildProperties buildProperties, String manifestVersion) {
        this.properties = properties;
        this.buildProperties = buildProperties;
        this.manifestVersion = manifestVersion;
    }

    public String currentVersion() {
        String configured = properties == null || properties.updates() == null
                ? null
                : properties.updates().currentVersion();
        String normalizedOverride = normalizeCandidate(configured);
        if (normalizedOverride != null) {
            return normalizedOverride;
        }
        String buildVersion = buildProperties == null ? null : buildProperties.getVersion();
        String normalizedBuild = normalizeCandidate(buildVersion);
        if (normalizedBuild != null) {
            return normalizedBuild;
        }
        String normalizedManifest = normalizeCandidate(manifestVersion);
        if (normalizedManifest != null) {
            return normalizedManifest;
        }
        return FALLBACK_VERSION;
    }

    public SemVer currentSemVer() {
        return SemVer.tryParse(currentVersion()).orElse(SemVer.of(1, 0, 0));
    }

    private static String normalizeCandidate(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.strip();
        if (trimmed.isEmpty() || "unknown".equalsIgnoreCase(trimmed)) {
            return null;
        }
        return SemVer.tryParse(trimmed)
                .map(SemVer::normalized)
                .filter(normalized -> normalized.length() <= MAX_VERSION_LENGTH)
                .orElse(null);
    }

    private static String readManifestVersion() {
        Package pkg = AppVersionProvider.class.getPackage();
        return pkg == null ? null : pkg.getImplementationVersion();
    }
}
