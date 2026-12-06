package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;

import com.elexvx.humite.config.HumiteProperties;
import java.time.Duration;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class HumitePropertiesBindingTest {
    private final ApplicationContextRunner contextRunner = new ApplicationContextRunner()
            .withUserConfiguration(BindingConfig.class);

    @Test
    void bindsAllUpdatesPropertiesAndNormalizesDockerImageWithTag() {
        contextRunner
                .withPropertyValues(
                        "humite.updates.github-owner=custom-owner",
                        "humite.updates.github-repo=custom-repo",
                        "humite.updates.github-api-base-url=http://127.0.0.1:18080/",
                        "humite.updates.github-token=ghp_test_token",
                        "humite.updates.manifest-url=https://updates.example.com/humite.json",
                        "humite.updates.current-version=1.2.3",
                        "humite.updates.docker-image=registry.internal:5000/org/humite:latest",
                        "humite.updates.request-timeout=15s",
                        "humite.updates.docker-pull-timeout=25m",
                        "humite.updates.auto-check-poll-delay=30m",
                        "humite.updates.upgrade-mode=simulated",
                        "humite.updates.upgrade-command=/opt/humite/upgrade.sh",
                        "humite.updates.docker-socket-path=/run/docker.sock",
                        "humite.updates.runtime-override=local"
                )
                .run(ctx -> {
                    assertThat(ctx).hasSingleBean(HumiteProperties.class);
                    HumiteProperties.Updates updates = ctx.getBean(HumiteProperties.class).updates();
                    assertThat(updates.githubOwner()).isEqualTo("custom-owner");
                    assertThat(updates.githubRepo()).isEqualTo("custom-repo");
                    assertThat(updates.githubApiBaseUrl()).isEqualTo("http://127.0.0.1:18080");
                    assertThat(updates.githubToken()).isEqualTo("ghp_test_token");
                    assertThat(updates.manifestUrl()).isEqualTo("https://updates.example.com/humite.json");
                    assertThat(updates.currentVersion()).isEqualTo("1.2.3");
                    assertThat(updates.dockerImage()).isEqualTo("registry.internal:5000/org/humite");
                    assertThat(updates.dockerImageWithTag("v1.3.0")).isEqualTo("registry.internal:5000/org/humite:v1.3.0");
                    assertThat(updates.requestTimeout()).isEqualTo(Duration.ofSeconds(15));
                    assertThat(updates.dockerPullTimeout()).isEqualTo(Duration.ofMinutes(25));
                    assertThat(updates.autoCheckPollDelay()).isEqualTo(Duration.ofMinutes(30));
                    assertThat(updates.upgradeMode()).isEqualTo("simulated");
                    assertThat(updates.upgradeCommand()).isEqualTo("/opt/humite/upgrade.sh");
                    assertThat(updates.dockerSocketPath()).isEqualTo("/run/docker.sock");
                    assertThat(updates.runtimeOverride()).isEqualTo("local");
                });
    }

    @Test
    void providesSensibleDefaultsWhenUpdatesPropertiesOmitted() {
        contextRunner.run(ctx -> {
            HumiteProperties.Updates updates = ctx.getBean(HumiteProperties.class).updates();
            assertThat(updates.githubOwner()).isEqualTo("johntao2004");
            assertThat(updates.githubRepo()).isEqualTo("Humite");
            assertThat(updates.githubApiBaseUrl()).isEqualTo("https://api.github.com");
            assertThat(updates.dockerImage()).isEqualTo("ghcr.io/johntao2004/humite");
            assertThat(updates.manifestUrl()).isEmpty();
            assertThat(updates.requestTimeout()).isEqualTo(Duration.ofSeconds(10));
            assertThat(updates.dockerPullTimeout()).isEqualTo(Duration.ofMinutes(15));
            assertThat(updates.autoCheckPollDelay()).isEqualTo(Duration.ofMinutes(15));
            assertThat(updates.upgradeMode()).isEqualTo("auto");
            assertThat(updates.dockerSocketPath()).isEqualTo("/var/run/docker.sock");
        });
    }

    @Test
    void normalizesBlankTagsAndMalformedDockerRepositories() {
        var defaultUpdates = new HumiteProperties.Updates(
                null, null, null, null, null, "///",
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        assertThat(defaultUpdates.dockerImage()).isEqualTo("ghcr.io/johntao2004/humite");
        assertThat(defaultUpdates.dockerImageWithTag(null)).isEqualTo("ghcr.io/johntao2004/humite:latest");
        assertThat(defaultUpdates.dockerImageWithTag("")).isEqualTo("ghcr.io/johntao2004/humite:latest");
        assertThat(defaultUpdates.dockerImageWithTag("   ")).isEqualTo("ghcr.io/johntao2004/humite:latest");

        var hostPortOnly = new HumiteProperties.Updates(
                null, null, null, null, null, "localhost:5000",
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        assertThat(hostPortOnly.dockerImage()).isEqualTo("ghcr.io/johntao2004/humite");

        var withTagAndDigest = new HumiteProperties.Updates(
                null, null, null, null, null, "registry:5000/org/humite:v1@sha256:abc",
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        assertThat(withTagAndDigest.dockerImage()).isEqualTo("registry:5000/org/humite");
        assertThat(withTagAndDigest.dockerImageWithTag(" v2.0.0 ")).isEqualTo("registry:5000/org/humite:v2.0.0");

        var hubImage = new HumiteProperties.Updates(
                null, null, null, null, null, "humite:latest",
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        assertThat(hubImage.dockerImage()).isEqualTo("humite");

        var slashOnlyApiBaseUrl = new HumiteProperties.Updates(
                null, null, "///", null, null, null,
                Duration.ofSeconds(10), Duration.ofMinutes(15), null, null, null, null
        );
        assertThat(slashOnlyApiBaseUrl.githubApiBaseUrl()).isEqualTo("https://api.github.com");

        contextRunner
                .withPropertyValues("humite.updates.github-api-base-url=///")
                .run(ctx -> assertThat(ctx.getBean(HumiteProperties.class).updates().githubApiBaseUrl())
                        .isEqualTo("https://api.github.com"));
    }

    @EnableConfigurationProperties(HumiteProperties.class)
    static class BindingConfig {
    }
}
