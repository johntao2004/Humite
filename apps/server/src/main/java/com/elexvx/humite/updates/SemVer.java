package com.elexvx.humite.updates;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Pure Java Semantic Versioning 2.0.0 parser and precedence comparator.
 */
public final class SemVer implements Comparable<SemVer> {
    private final int major;
    private final int minor;
    private final int patch;
    private final List<String> prerelease;
    private final String buildMetadata;

    private SemVer(int major, int minor, int patch, List<String> prerelease, String buildMetadata) {
        this.major = major;
        this.minor = minor;
        this.patch = patch;
        this.prerelease = List.copyOf(prerelease);
        this.buildMetadata = buildMetadata == null ? "" : buildMetadata;
    }

    public static SemVer of(int major, int minor, int patch) {
        if (major < 0 || minor < 0 || patch < 0) {
            throw new IllegalArgumentException("Version components must be non-negative");
        }
        return new SemVer(major, minor, patch, List.of(), "");
    }

    public static SemVer parse(String raw) {
        return tryParse(raw).orElseThrow(() -> new IllegalArgumentException("Invalid SemVer string: " + raw));
    }

    public static Optional<SemVer> tryParse(String raw) {
        if (raw == null) {
            return Optional.empty();
        }
        String trimmed = raw.strip();
        if (trimmed.isEmpty()) {
            return Optional.empty();
        }
        if (trimmed.charAt(0) == 'v' || trimmed.charAt(0) == 'V') {
            trimmed = trimmed.substring(1);
            if (trimmed.isEmpty()) {
                return Optional.empty();
            }
        }

        String build = "";
        int plusIndex = trimmed.indexOf('+');
        String withoutBuild = trimmed;
        if (plusIndex >= 0) {
            build = trimmed.substring(plusIndex + 1);
            withoutBuild = trimmed.substring(0, plusIndex);
            if (!isValidIdentifierList(build, false)) {
                return Optional.empty();
            }
        }

        List<String> prereleaseParts = List.of();
        int dashIndex = withoutBuild.indexOf('-');
        String coreRaw = withoutBuild;
        if (dashIndex >= 0) {
            String prereleaseRaw = withoutBuild.substring(dashIndex + 1);
            coreRaw = withoutBuild.substring(0, dashIndex);
            if (!isValidIdentifierList(prereleaseRaw, true)) {
                return Optional.empty();
            }
            prereleaseParts = List.of(prereleaseRaw.split("\\.", -1));
        }

        String[] coreParts = coreRaw.split("\\.", -1);
        if (coreParts.length != 3) {
            return Optional.empty();
        }
        Integer major = parseCoreSegment(coreParts[0]);
        Integer minor = parseCoreSegment(coreParts[1]);
        Integer patch = parseCoreSegment(coreParts[2]);
        if (major == null || minor == null || patch == null) {
            return Optional.empty();
        }
        return Optional.of(new SemVer(major, minor, patch, prereleaseParts, build));
    }

    public static boolean isNewer(String candidateTag, String currentVersion) {
        Optional<SemVer> candidate = tryParse(candidateTag);
        Optional<SemVer> current = tryParse(currentVersion);
        return candidate.isPresent() && current.isPresent() && candidate.get().isNewerThan(current.get());
    }

    public int major() {
        return major;
    }

    public int minor() {
        return minor;
    }

    public int patch() {
        return patch;
    }

    public List<String> prerelease() {
        return prerelease;
    }

    public String buildMetadata() {
        return buildMetadata;
    }

    public boolean isPrerelease() {
        return !prerelease.isEmpty();
    }

    public boolean isNewerThan(SemVer other) {
        return compareTo(Objects.requireNonNull(other, "other")) > 0;
    }

    public String normalized() {
        StringBuilder sb = new StringBuilder();
        sb.append(major).append('.').append(minor).append('.').append(patch);
        if (!prerelease.isEmpty()) {
            sb.append('-').append(String.join(".", prerelease));
        }
        if (!buildMetadata.isEmpty()) {
            sb.append('+').append(buildMetadata);
        }
        return sb.toString();
    }

    public String canonical() {
        if (prerelease.isEmpty()) {
            return major + "." + minor + "." + patch;
        }
        return major + "." + minor + "." + patch + "-" + String.join(".", prerelease);
    }

    @Override
    public int compareTo(SemVer other) {
        int cmp = Integer.compare(major, other.major);
        if (cmp != 0) {
            return cmp;
        }
        cmp = Integer.compare(minor, other.minor);
        if (cmp != 0) {
            return cmp;
        }
        cmp = Integer.compare(patch, other.patch);
        if (cmp != 0) {
            return cmp;
        }
        boolean thisPre = !prerelease.isEmpty();
        boolean otherPre = !other.prerelease.isEmpty();
        if (!thisPre && !otherPre) {
            return 0;
        }
        if (!thisPre) {
            return 1;
        }
        if (!otherPre) {
            return -1;
        }
        int limit = Math.min(prerelease.size(), other.prerelease.size());
        for (int i = 0; i < limit; i++) {
            String left = prerelease.get(i);
            String right = other.prerelease.get(i);
            int partCmp = comparePrereleaseIdentifier(left, right);
            if (partCmp != 0) {
                return partCmp;
            }
        }
        return Integer.compare(prerelease.size(), other.prerelease.size());
    }

    @Override
    public boolean equals(Object obj) {
        if (this == obj) {
            return true;
        }
        if (!(obj instanceof SemVer other)) {
            return false;
        }
        return major == other.major
                && minor == other.minor
                && patch == other.patch
                && prerelease.equals(other.prerelease);
    }

    @Override
    public int hashCode() {
        return Objects.hash(major, minor, patch, prerelease);
    }

    @Override
    public String toString() {
        return normalized();
    }

    private static int comparePrereleaseIdentifier(String left, String right) {
        boolean leftNumeric = isAllAsciiDigits(left);
        boolean rightNumeric = isAllAsciiDigits(right);
        if (leftNumeric && rightNumeric) {
            if (left.length() != right.length()) {
                return Integer.compare(left.length(), right.length());
            }
            return left.compareTo(right);
        }
        if (leftNumeric) {
            return -1;
        }
        if (rightNumeric) {
            return 1;
        }
        return left.compareTo(right);
    }

    private static Integer parseCoreSegment(String segment) {
        if (segment.isEmpty() || !isAllAsciiDigits(segment)) {
            return null;
        }
        if (segment.length() > 1 && segment.charAt(0) == '0') {
            return null;
        }
        try {
            return Integer.parseInt(segment);
        } catch (NumberFormatException ex) {
            return null;
        }
    }

    private static boolean isValidIdentifierList(String raw, boolean rejectNumericLeadingZeros) {
        if (raw.isEmpty()) {
            return false;
        }
        String[] segments = raw.split("\\.", -1);
        List<String> checked = new ArrayList<>(segments.length);
        for (String segment : segments) {
            if (segment.isEmpty() || !isIdentifierChars(segment)) {
                return false;
            }
            if (rejectNumericLeadingZeros && isAllAsciiDigits(segment)
                    && segment.length() > 1 && segment.charAt(0) == '0') {
                return false;
            }
            checked.add(segment);
        }
        return !checked.isEmpty();
    }

    private static boolean isIdentifierChars(String segment) {
        for (int i = 0; i < segment.length(); i++) {
            char ch = segment.charAt(i);
            boolean allowed = (ch >= '0' && ch <= '9')
                    || (ch >= 'A' && ch <= 'Z')
                    || (ch >= 'a' && ch <= 'z')
                    || ch == '-';
            if (!allowed) {
                return false;
            }
        }
        return true;
    }

    private static boolean isAllAsciiDigits(String segment) {
        for (int i = 0; i < segment.length(); i++) {
            char ch = segment.charAt(i);
            if (ch < '0' || ch > '9') {
                return false;
            }
        }
        return !segment.isEmpty();
    }
}
