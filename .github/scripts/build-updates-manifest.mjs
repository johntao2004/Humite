#!/usr/bin/env node
import fs from "node:fs";

/**
 * Normalizes a tag string into a SemVer tuple for ordering when published_at is absent or equal.
 * Supports `v1.2.3` and `v1.2.3-rc.1`.
 */
export function parseSemVerTag(rawTag) {
  if (typeof rawTag !== "string") return null;
  const trimmed = rawTag.trim();
  const match = /^[vV]?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(trimmed);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? "",
  };
}

function comparePreIdentifiers(a, b) {
  const numA = /^\d+$/.test(a);
  const numB = /^\d+$/.test(b);
  if (numA && numB) return Number(a) - Number(b);
  if (numA) return -1;
  if (numB) return 1;
  return a.localeCompare(b);
}

export function compareSemVerDesc(leftTag, rightTag) {
  const left = parseSemVerTag(leftTag);
  const right = parseSemVerTag(rightTag);
  if (!left || !right) return 0;
  if (left.major !== right.major) return right.major - left.major;
  if (left.minor !== right.minor) return right.minor - left.minor;
  if (left.patch !== right.patch) return right.patch - left.patch;
  if (!left.prerelease && !right.prerelease) return 0;
  if (!left.prerelease) return -1;
  if (!right.prerelease) return 1;
  const leftParts = left.prerelease.split(".");
  const rightParts = right.prerelease.split(".");
  const len = Math.max(leftParts.length, rightParts.length);
  for (let i = 0; i < len; i++) {
    if (i >= leftParts.length) return 1;
    if (i >= rightParts.length) return -1;
    const diff = comparePreIdentifiers(leftParts[i], rightParts[i]);
    if (diff !== 0) return -diff;
  }
  return 0;
}

export function buildUpdatesManifest(rawReleases, repository = "johntao2004/Humite", nowIso = new Date().toISOString()) {
  const normalized = [];
  for (const item of Array.isArray(rawReleases) ? rawReleases : []) {
    if (!item || item.draft) continue;
    const tagName = typeof item.tag_name === "string" ? item.tag_name.trim() : "";
    const parsed = parseSemVerTag(tagName);
    if (!parsed) continue;
    const version = `${parsed.major}.${parsed.minor}.${parsed.patch}${parsed.prerelease ? `-${parsed.prerelease}` : ""}`;
    const prerelease = Boolean(item.prerelease) || parsed.prerelease.length > 0;
    normalized.push({
      tagName,
      version,
      name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : tagName,
      body: typeof item.body === "string" ? item.body : "",
      htmlUrl: typeof item.html_url === "string" && item.html_url.trim()
        ? item.html_url.trim()
        : `https://github.com/${repository}/releases/tag/${encodeURIComponent(tagName)}`,
      prerelease,
      publishedAt: typeof item.published_at === "string" && item.published_at.trim()
        ? item.published_at.trim()
        : null,
      dockerTags: [version, `v${version}`, ...(prerelease ? [] : ["latest"])],
    });
  }

  normalized.sort((a, b) => compareSemVerDesc(a.tagName, b.tagName));

  const latestStable = normalized.find((item) => !item.prerelease) ?? null;
  const latestAny = normalized[0] ?? null;

  return {
    schemaVersion: 1,
    repository,
    generatedAt: nowIso,
    stable: latestStable,
    prerelease: latestAny,
    releases: normalized.slice(0, 30),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const inputPath = process.argv[2];
  const outputPath = process.argv[3] || "updates.json";
  const repo = process.argv[4] || process.env.GITHUB_REPOSITORY || "johntao2004/Humite";
  const rawText = inputPath ? fs.readFileSync(inputPath, "utf8") : fs.readFileSync(0, "utf8");
  const releases = JSON.parse(rawText);
  const manifest = buildUpdatesManifest(releases, repo);
  fs.writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
}
