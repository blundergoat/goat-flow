#!/usr/bin/env node

/**
 * Compare the browser-use and Playwright pins in scripts/browser_tools.py with PyPI.
 * No manifest tool can read pins kept in Python source, so preflight runs this to show when they fall behind.
 * A pinned version with a known security advisory warns at once. A newer release warns once it has waited 3 days
 * (patch) or 7 days (minor or major). Each row is `<PASS|WARN|SKIP|FAIL>\t<message>` for preflight to record.
 */
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Days a newer release must be public before it earns a warning, by how far it moves from the pin. */
export const WAIT_DAYS = { patch: 3, minor: 7, major: 7 };
const DAY_MS = 24 * 60 * 60 * 1000;
const HELPER = new URL("./browser_tools.py", import.meta.url);
const STEPS =
  "Bump PINS in scripts/browser_tools.py and test/unit/playbook-contract.test.ts, then run bash scripts/install-browser-tools.sh.";

/**
 * Read the pinned versions from the installer helper.
 *
 * @param source - text of scripts/browser_tools.py
 * @returns PyPI package names mapped to their pinned versions
 * @throws {Error} when the PINS line is missing or no longer has its two-version shape
 */
export function readPins(source) {
  const match = source.match(/^PINS = \("([^"]+)", "([^"]+)"\)/mu);
  if (!match) {
    throw new Error(
      'scripts/browser_tools.py has no PINS = ("<browser-use>", "<playwright>") line',
    );
  }
  return { "browser-use": match[1], playwright: match[2] };
}

/** Return the numeric parts of a final release. Prereleases and other forms return null. */
function releaseParts(version) {
  return /^\d+(?:\.\d+)*$/u.test(version)
    ? version.split(".").map(Number)
    : null;
}

/** Compare numeric version parts. A missing part counts as zero. */
function compareParts(left, right) {
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Name how far a newer release moves from the pin. A missing part counts as zero. */
function updateKind(pinned, next) {
  if ((next[0] ?? 0) !== (pinned[0] ?? 0)) return "major";
  return (next[1] ?? 0) !== (pinned[1] ?? 0) ? "minor" : "patch";
}

/** Format a time as its UTC calendar day. */
function day(time) {
  return time.toISOString().slice(0, 10);
}

/**
 * List the final releases that still have a file that is not yanked. The order is deterministic: oldest version first.
 * Prereleases and fully yanked versions never appear, so callers can treat every entry as installable.
 *
 * @param releases - the `releases` map from PyPI's JSON API
 * @returns each version with its numeric parts and the time its first live file was uploaded
 */
export function finalReleases(releases) {
  const list = [];
  for (const [version, files] of Object.entries(releases)) {
    const parts = releaseParts(version);
    const live = Array.isArray(files)
      ? files.filter((file) => !file.yanked)
      : [];
    if (!parts || live.length === 0) continue;
    const uploaded = new Date(
      Math.min(...live.map((file) => Date.parse(file.upload_time_iso_8601))),
    );
    list.push({ version, parts, uploaded });
  }
  return list.sort((left, right) => compareParts(left.parts, right.parts));
}

/**
 * Keep the advisories that still apply. PyPI lists one issue under each of its IDs, so aliases are merged.
 *
 * @param vulnerabilities - the `vulnerabilities` list from PyPI's JSON API for the pinned version
 * @returns one entry per advisory that has not been withdrawn
 */
export function knownAdvisories(vulnerabilities) {
  const seen = new Set();
  const advisories = [];
  for (const entry of Array.isArray(vulnerabilities) ? vulnerabilities : []) {
    if (!entry || entry.withdrawn || seen.has(entry.id)) continue;
    for (const id of [entry.id, ...(entry.aliases ?? [])]) seen.add(id);
    advisories.push(entry);
  }
  return advisories;
}

/**
 * Decide the preflight verdict for one pinned package.
 *
 * @param name - PyPI package name
 * @param pinned - version in PINS
 * @param releases - result of finalReleases for the package
 * @param advisories - result of knownAdvisories for the pinned version
 * @param now - time the check runs
 * @returns a PASS or WARN status with the message preflight shows
 */
export function assessPin(name, pinned, releases, advisories, now) {
  if (advisories.length > 0) {
    const fixes = [
      ...new Set(advisories.flatMap((entry) => entry.fixed_in ?? [])),
    ];
    const fix =
      fixes.length > 0
        ? `Fixed in ${fixes.join(", ")}.`
        : "PyPI lists no fixed release yet.";
    return {
      status: "WARN",
      message: `${name} ${pinned} has a known security advisory (${advisories.map((entry) => entry.id).join(", ")}). ${fix} Upgrade now: ${STEPS}`,
    };
  }
  const pinnedParts = releaseParts(pinned);
  const newer = pinnedParts
    ? releases.filter((release) => compareParts(release.parts, pinnedParts) > 0)
    : [];
  if (newer.length === 0) {
    return {
      status: "PASS",
      message: `${name} ${pinned} is the newest final release`,
    };
  }
  const timed = newer.map((release) => {
    const kind = updateKind(pinnedParts, release.parts);
    const due = new Date(release.uploaded.getTime() + WAIT_DAYS[kind] * DAY_MS);
    return { ...release, kind, due };
  });
  const ready = timed.filter((release) => release.due <= now);
  if (ready.length === 0) {
    // The release whose wait ends first decides when the warning appears.
    const next = timed.reduce((soonest, release) =>
      release.due < soonest.due ? release : soonest,
    );
    return {
      status: "PASS",
      message: `${name} ${pinned} pinned; ${next.kind} release ${next.version} came out ${day(next.uploaded)}, bump due ${day(next.due)}`,
    };
  }
  const target = ready.at(-1);
  const review =
    target.kind === "major"
      ? " Read the release notes and test before bumping: the major version changed."
      : "";
  return {
    status: "WARN",
    message: `${name} ${pinned} is behind ${target.version}, a ${target.kind} release from ${day(target.uploaded)}. ${STEPS}${review}`,
  };
}

/**
 * Fetch one PyPI JSON document.
 *
 * @param url - PyPI JSON API address
 * @returns the parsed body
 * @throws {Error} when PyPI cannot be reached within 10 seconds or answers with an error status
 */
async function fetchJson(url) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/**
 * Fetch a package's release map and the advisories PyPI lists for the pinned version.
 *
 * @param name - PyPI package name
 * @param version - pinned version
 * @returns the `releases` map and the pinned version's `vulnerabilities` list
 * @throws {Error} when either request fails or PyPI returns another shape
 */
async function fetchPackage(name, version) {
  const base = `https://pypi.org/pypi/${encodeURIComponent(name)}`;
  const [project, release] = await Promise.all([
    fetchJson(`${base}/json`),
    fetchJson(`${base}/${encodeURIComponent(version)}/json`),
  ]);
  const releases = project?.releases;
  const vulnerabilities = release?.vulnerabilities;
  if (
    !releases ||
    typeof releases !== "object" ||
    !Array.isArray(vulnerabilities)
  )
    throw new Error("unexpected PyPI response");
  return { releases, vulnerabilities };
}

/**
 * Check every pin against PyPI. An unreachable index skips that package, so offline runs never fail on it.
 *
 * @param source - text of scripts/browser_tools.py
 * @param lookup - returns a package's `releases` map and its pinned version's `vulnerabilities` list
 * @param now - time the check runs
 * @returns one verdict row per pinned package
 * @throws {Error} when the PINS line cannot be read
 */
export async function checkPins(source, lookup, now) {
  const pins = readPins(source);
  const names = Object.keys(pins);
  const results = await Promise.allSettled(
    names.map((name) => lookup(name, pins[name])),
  );
  return names.map((name, index) => {
    const result = results[index];
    if (result.status === "rejected") {
      const reason =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      return {
        status: "SKIP",
        message: `${name} ${pins[name]}: PyPI unreachable (${reason}), releases and advisories not checked`,
      };
    }
    return assessPin(
      name,
      pins[name],
      finalReleases(result.value.releases),
      knownAdvisories(result.value.vulnerabilities),
      now,
    );
  });
}

/** Print one row per pin. A PINS line that cannot be read reports FAIL and exits 1. */
async function main() {
  let rows;
  try {
    rows = await checkPins(
      readFileSync(HELPER, "utf8"),
      fetchPackage,
      new Date(),
    );
  } catch (error) {
    console.log(
      `FAIL\t${error instanceof Error ? error.message : String(error)}`,
    );
    process.exitCode = 1;
    return;
  }
  for (const row of rows) console.log(`${row.status}\t${row.message}`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
