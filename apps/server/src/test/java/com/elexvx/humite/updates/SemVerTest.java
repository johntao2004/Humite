package com.elexvx.humite.updates;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.List;
import org.junit.jupiter.api.Test;

class SemVerTest {

    @Test
    void parsesValidVersionsWithOptionalPrefixPrereleaseAndBuildMetadata() {
        SemVer plain = SemVer.parse("1.2.3");
        assertThat(plain.major()).isEqualTo(1);
        assertThat(plain.minor()).isEqualTo(2);
        assertThat(plain.patch()).isEqualTo(3);
        assertThat(plain.isPrerelease()).isFalse();
        assertThat(plain.normalized()).isEqualTo("1.2.3");

        SemVer lowerPrefix = SemVer.parse("v0.0.1");
        assertThat(lowerPrefix.normalized()).isEqualTo("0.0.1");

        SemVer upperPrefix = SemVer.parse(" V10.20.30 ");
        assertThat(upperPrefix.major()).isEqualTo(10);
        assertThat(upperPrefix.minor()).isEqualTo(20);
        assertThat(upperPrefix.patch()).isEqualTo(30);

        SemVer full = SemVer.parse("v1.2.3-rc.1+build.42");
        assertThat(full.isPrerelease()).isTrue();
        assertThat(full.prerelease()).containsExactly("rc", "1");
        assertThat(full.buildMetadata()).isEqualTo("build.42");
        assertThat(full.canonical()).isEqualTo("1.2.3-rc.1");
        assertThat(full.normalized()).isEqualTo("1.2.3-rc.1+build.42");

        SemVer numericLeadingZeroAlphanumeric = SemVer.parse("1.0.0-01a");
        assertThat(numericLeadingZeroAlphanumeric.prerelease()).containsExactly("01a");
    }

    @Test
    void rejectsMalformedOrNonSemverTagsWithoutThrowingInTryParse() {
        List<String> invalid = List.of(
                "", "   ", "v", "V", "1", "1.2", "1.2.3.4",
                "vv1.2.3", "v 1.2.3", "01.2.3", "1.02.3", "1.2.03",
                "-1.2.3", "1.-2.3", "abc", "nightly-20261123",
                "1.0.0-", "1.0.0+", "1.0.0-alpha..1", "1.0.0-01",
                "1.0.0+build..1", "1.0.0-alpha_1", "999999999999.0.0"
        );
        assertThat(SemVer.tryParse(null)).isEmpty();
        for (String candidate : invalid) {
            assertThat(SemVer.tryParse(candidate)).as("candidate=%s", candidate).isEmpty();
            assertThatThrownBy(() -> SemVer.parse(candidate))
                    .isInstanceOf(IllegalArgumentException.class);
        }
    }

    @Test
    void enforcesSemVer2PrecedenceRulesAndIgnoresBuildMetadata() {
        List<String> ascending = List.of(
                "1.0.0-1",
                "1.0.0-2",
                "1.0.0-10",
                "1.0.0-99",
                "1.0.0-20261123000001",
                "1.0.0-SNAPSHOT",
                "1.0.0-alpha",
                "1.0.0-alpha.1",
                "1.0.0-alpha.beta",
                "1.0.0-beta",
                "1.0.0-beta.2",
                "1.0.0-beta.11",
                "1.0.0-rc.1",
                "1.0.0",
                "1.2.0",
                "1.10.0",
                "2.0.0",
                "2.1.0",
                "2.1.1"
        );
        for (int i = 0; i < ascending.size() - 1; i++) {
            SemVer left = SemVer.parse(ascending.get(i));
            SemVer right = SemVer.parse(ascending.get(i + 1));
            assertThat(left.compareTo(right))
                    .as("%s < %s", ascending.get(i), ascending.get(i + 1))
                    .isLessThan(0);
            assertThat(right.isNewerThan(left)).isTrue();
            assertThat(left.isNewerThan(right)).isFalse();
        }

        SemVer buildA = SemVer.parse("1.0.0+20130313144700");
        SemVer buildB = SemVer.parse("1.0.0+exp.sha.5114f85");
        assertThat(buildA).isEqualByComparingTo(buildB);
        assertThat(buildA).isEqualTo(buildB);
        assertThat(buildA.hashCode()).isEqualTo(buildB.hashCode());
        assertThat(SemVer.isNewer("v1.2.0", "1.0.0")).isTrue();
        assertThat(SemVer.isNewer("bad-tag", "1.0.0")).isFalse();
    }
}
