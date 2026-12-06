package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;

import com.elexvx.humite.config.HumiteProperties;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.boot.info.BuildProperties;

class AppVersionProviderTest {

    @Test
    void resolvesVersionInPriorityOrderOverrideBuildManifestFallback() {
        Properties buildPropsMap = new Properties();
        buildPropsMap.setProperty("version", "1.4.0-SNAPSHOT");
        BuildProperties buildProperties = new BuildProperties(buildPropsMap);

        var withOverride = new AppVersionProvider(propsWithVersion("v2.1.0"), buildProperties, "1.2.0");
        assertThat(withOverride.currentVersion()).isEqualTo("2.1.0");
        assertThat(withOverride.currentSemVer()).isEqualByComparingTo(SemVer.parse("2.1.0"));

        var fromBuild = new AppVersionProvider(propsWithVersion(""), buildProperties, "1.2.0");
        assertThat(fromBuild.currentVersion()).isEqualTo("1.4.0-SNAPSHOT");
        assertThat(fromBuild.currentSemVer().isPrerelease()).isTrue();

        var fromManifest = new AppVersionProvider(propsWithVersion("unknown"), null, "v1.2.0");
        assertThat(fromManifest.currentVersion()).isEqualTo("1.2.0");

        var fallback = new AppVersionProvider(propsWithVersion(null), null, " ");
        assertThat(fallback.currentVersion()).isEqualTo("1.0.0");
        assertThat(fallback.currentSemVer()).isEqualByComparingTo(SemVer.of(1, 0, 0));

        var invalidOverride = new AppVersionProvider(propsWithVersion("dev-snapshot"), buildProperties, "1.2.0");
        assertThat(invalidOverride.currentVersion()).isEqualTo("1.4.0-SNAPSHOT");
        assertThat(invalidOverride.currentSemVer()).isEqualByComparingTo(SemVer.parse("1.4.0-SNAPSHOT"));
        assertThat(SemVer.isNewer("v2.0.0", invalidOverride.currentVersion())).isTrue();

        var leadingZeroOverride = new AppVersionProvider(propsWithVersion("v01.2.3"), buildProperties, "1.2.0");
        assertThat(leadingZeroOverride.currentVersion()).isEqualTo("1.4.0-SNAPSHOT");
        assertThat(SemVer.isNewer("v2.0.0", leadingZeroOverride.currentVersion())).isTrue();
    }

    @Test
    void imageVersionFileSupersedesInheritedContainerEnvOverride(@TempDir Path tempDir) throws Exception {
        Path versionFile = tempDir.resolve("VERSION");
        Files.writeString(versionFile, "v1.1.2\n");
        String baked = AppVersionProvider.readImageVersion(versionFile);

        var provider = new AppVersionProvider(propsWithVersion("1.1.0"), null, "1.0.0", baked);
        assertThat(provider.currentVersion()).isEqualTo("1.1.2");
        assertThat(AppVersionProvider.readImageVersion(tempDir.resolve("MISSING"))).isNull();
    }

    private static HumiteProperties propsWithVersion(String version) {
        var updates = new HumiteProperties.Updates(
                null, null, null, null, version, null,
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        return new HumiteProperties(
                null, null, null, null, null, null, null, null, null, null, null, updates
        );
    }
}
