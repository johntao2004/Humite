export interface ParsedSemVer {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function isAllAsciiDigits(segment: string): boolean {
  return /^[0-9]+$/.test(segment);
}

function parseCoreSegment(segment: string): number | null {
  if (!isAllAsciiDigits(segment)) return null;
  if (segment.length > 1 && segment.startsWith("0")) return null;
  const parsed = Number(segment);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function isValidIdentifierList(raw: string, rejectNumericLeadingZeros: boolean): boolean {
  if (!raw) return false;
  const segments = raw.split(".");
  for (const segment of segments) {
    if (!segment || !/^[0-9A-Za-z-]+$/.test(segment)) {
      return false;
    }
    if (
      rejectNumericLeadingZeros
      && isAllAsciiDigits(segment)
      && segment.length > 1
      && segment.startsWith("0")
    ) {
      return false;
    }
  }
  return segments.length > 0;
}

export function parseSemVer(raw: string | null | undefined): ParsedSemVer | null {
  if (!raw) return null;
  let trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("v") || trimmed.startsWith("V")) {
    trimmed = trimmed.slice(1);
    if (!trimmed) return null;
  }

  const plusIndex = trimmed.indexOf("+");
  let withoutBuild = trimmed;
  if (plusIndex >= 0) {
    const build = trimmed.slice(plusIndex + 1);
    withoutBuild = trimmed.slice(0, plusIndex);
    if (!isValidIdentifierList(build, false)) {
      return null;
    }
  }

  let prerelease: string[] = [];
  const dashIndex = withoutBuild.indexOf("-");
  let coreRaw = withoutBuild;
  if (dashIndex >= 0) {
    const prereleaseRaw = withoutBuild.slice(dashIndex + 1);
    coreRaw = withoutBuild.slice(0, dashIndex);
    if (!isValidIdentifierList(prereleaseRaw, true)) {
      return null;
    }
    prerelease = prereleaseRaw.split(".");
  }

  const coreParts = coreRaw.split(".");
  if (coreParts.length !== 3) return null;
  const major = parseCoreSegment(coreParts[0]);
  const minor = parseCoreSegment(coreParts[1]);
  const patch = parseCoreSegment(coreParts[2]);
  if (major === null || minor === null || patch === null) {
    return null;
  }

  return { major, minor, patch, prerelease };
}

function comparePrereleaseIdentifier(left: string, right: string): number {
  const leftNumeric = isAllAsciiDigits(left);
  const rightNumeric = isAllAsciiDigits(right);
  if (leftNumeric && rightNumeric) {
    if (left.length !== right.length) {
      return left.length < right.length ? -1 : 1;
    }
    return left < right ? -1 : left > right ? 1 : 0;
  }
  if (leftNumeric) return -1;
  if (rightNumeric) return 1;
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareSemVer(left: ParsedSemVer, right: ParsedSemVer): number {
  if (left.major !== right.major) return left.major < right.major ? -1 : 1;
  if (left.minor !== right.minor) return left.minor < right.minor ? -1 : 1;
  if (left.patch !== right.patch) return left.patch < right.patch ? -1 : 1;

  const leftPre = left.prerelease.length > 0;
  const rightPre = right.prerelease.length > 0;
  if (!leftPre && !rightPre) return 0;
  if (!leftPre) return 1;
  if (!rightPre) return -1;

  const limit = Math.min(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < limit; i++) {
    const cmp = comparePrereleaseIdentifier(left.prerelease[i], right.prerelease[i]);
    if (cmp !== 0) return cmp;
  }
  if (left.prerelease.length === right.prerelease.length) return 0;
  return left.prerelease.length < right.prerelease.length ? -1 : 1;
}

export function isNewerSemVer(
  candidateTag: string | null | undefined,
  currentVersion: string | null | undefined,
): boolean {
  const candidate = parseSemVer(candidateTag);
  const current = parseSemVer(currentVersion);
  if (!candidate || !current) return false;
  return compareSemVer(candidate, current) > 0;
}
