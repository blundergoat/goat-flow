/**
 * Unit tests for the preflight check that compares browser-tool pins with PyPI.
 * Release maps and advisories are fixtures, so no test reaches the network.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  WAIT_DAYS,
  assessPin,
  checkPins,
  finalReleases,
  knownAdvisories,
  readPins,
} from "../../scripts/check-browser-pins.mjs";

const NOW = new Date("2026-12-21T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Build one file entry in PyPI's release map.
 *
 * @param uploaded - ISO upload time of the file
 * @param yanked - whether PyPI marks the file as yanked
 * @returns the fields the checker reads
 */
const file = (uploaded: string, yanked = false) => ({
  upload_time_iso_8601: uploaded,
  yanked,
});
/**
 * Describe the final releases of a package, each released a number of days before NOW.
 *
 * @param ages - version mapped to its age in days
 * @returns the release list assessPin expects
 */
const aged = (ages: Record<string, number>) =>
  finalReleases(
    Object.fromEntries(
      Object.entries(ages).map(([version, days]) => [
        version,
        [file(new Date(NOW.getTime() - days * DAY_MS).toISOString())],
      ]),
    ),
  );

describe("browser pin freshness check", () => {
  // The checker reads the shipped helper, so a reformatted PINS line must fail here rather than silently skip.
  it("reads both pins from the real installer helper", () => {
    const helper = readFileSync(
      join(import.meta.dirname, "../../scripts/browser_tools.py"),
      "utf8",
    );
    const pins = readPins(helper);
    assert.deepEqual(Object.keys(pins), ["browser-use", "playwright"]);
    assert.match(pins["browser-use"], /^\d+\.\d+\.\d+$/u);
    assert.match(pins.playwright, /^\d+\.\d+\.\d+$/u);
    assert.throws(() => readPins('PINS = "1.0.12"\n'), /no PINS = /u);
  });

  // Version order must be numeric, and prereleases or fully yanked versions must never be recommended.
  it("lists final releases that are still available in version order", () => {
    const releases = finalReleases({
      "1.0.12": [file("2026-12-08T21:35:27Z"), file("2026-12-08T22:00:00Z")],
      "1.0.9": [file("2026-12-01T00:00:00Z")],
      "1.0.13": [file("2026-12-19T00:00:00Z", true)],
      "1.1.0rc1": [file("2026-12-20T00:00:00Z")],
    });
    assert.deepEqual(
      releases.map((release) => release.version),
      ["1.0.9", "1.0.12"],
    );
    assert.equal(
      releases[1].uploaded.toISOString(),
      "2026-12-08T21:35:27.000Z",
    );
  });

  // Each kind of update has its own wait. A release inside its wait passes with a date, and after it warns.
  it("waits 3 days for patches and 7 for minor or major releases", () => {
    assert.deepEqual(WAIT_DAYS, { patch: 3, minor: 7, major: 7 });
    const cases = [
      ["1.0.13", 2, "PASS"],
      ["1.0.13", 3, "WARN"],
      ["1.1.0", 6, "PASS"],
      ["1.1.0", 7, "WARN"],
      ["2.0.0", 6, "PASS"],
      ["2.0.0", 7, "WARN"],
    ] as const;
    for (const [version, days, status] of cases) {
      const verdict = assessPin(
        "browser-use",
        "1.0.12",
        aged({ "1.0.12": 30, [version]: days }),
        [],
        NOW,
      );
      assert.equal(verdict.status, status, `${version} at ${days} days`);
    }
    const waiting = assessPin(
      "browser-use",
      "1.0.12",
      aged({ "1.0.12": 30, "1.0.13": 2 }),
      [],
      NOW,
    );
    assert.match(
      waiting.message,
      /patch release 1\.0\.13 came out 2026-12-19, bump due 2026-12-22$/u,
    );
    const major = assessPin(
      "browser-use",
      "1.0.12",
      aged({ "2.0.0": 7 }),
      [],
      NOW,
    );
    assert.match(
      major.message,
      /behind 2\.0\.0, a major release[\s\S]+install-browser-tools\.sh\. Read the release notes and test before bumping/u,
    );
    const minor = assessPin(
      "browser-use",
      "1.0.12",
      aged({ "1.1.0": 7 }),
      [],
      NOW,
    );
    assert.doesNotMatch(minor.message, /release notes/u);
  });

  // A due patch must not hide behind a newer minor release that is still waiting.
  it("recommends the newest release whose wait is over", () => {
    const verdict = assessPin(
      "playwright",
      "1.66.1",
      aged({ "1.66.1": 10, "1.66.2": 4, "1.67.0": 1 }),
      [],
      NOW,
    );
    assert.equal(verdict.status, "WARN");
    assert.match(verdict.message, /behind 1\.66\.2, a patch release/u);
    assert.deepEqual(
      assessPin("playwright", "1.66.1", aged({ "1.66.1": 10 }), [], NOW),
      {
        status: "PASS",
        message: "playwright 1.66.1 is the newest final release",
      },
    );
  });

  // A known advisory warns at once even with no newer release, and one issue listed under several IDs counts once.
  it("warns at once on a security advisory for the pinned version", () => {
    const advisories = knownAdvisories([
      {
        id: "PYSEC-2026-1",
        aliases: ["CVE-2026-1", "GHSA-aaaa"],
        fixed_in: ["1.0.13"],
        withdrawn: null,
      },
      {
        id: "GHSA-aaaa",
        aliases: ["CVE-2026-1", "PYSEC-2026-1"],
        fixed_in: ["1.0.13"],
        withdrawn: null,
      },
      {
        id: "GHSA-gone",
        aliases: [],
        fixed_in: [],
        withdrawn: "2026-12-01T00:00:00Z",
      },
    ]);
    assert.deepEqual(
      advisories.map((entry) => entry.id),
      ["PYSEC-2026-1"],
    );
    const verdict = assessPin(
      "browser-use",
      "1.0.12",
      aged({ "1.0.12": 30, "1.0.13": 0 }),
      advisories,
      NOW,
    );
    assert.equal(verdict.status, "WARN");
    assert.match(
      verdict.message,
      /^browser-use 1\.0\.12 has a known security advisory \(PYSEC-2026-1\)\. Fixed in 1\.0\.13\. Upgrade now: Bump PINS/u,
    );
    const unfixed = assessPin(
      "browser-use",
      "1.0.12",
      aged({ "1.0.12": 30 }),
      [{ id: "GHSA-open", aliases: [], fixed_in: [], withdrawn: null }],
      NOW,
    );
    assert.match(unfixed.message, /PyPI lists no fixed release yet\./u);
  });

  // An offline machine or CI outage must skip the check, because preflight treats a FAIL row as a blocking error.
  it("skips each package PyPI cannot answer for", async () => {
    const source = 'PINS = ("1.0.12", "1.66.1")  # browser-use, playwright\n';
    const asked: string[] = [];
    const rows = await checkPins(
      source,
      async (name: string, version: string) => {
        asked.push(`${name}==${version}`);
        if (name === "playwright") throw new Error("fetch failed");
        return {
          releases: { "1.0.12": [file("2026-12-08T21:35:27Z")] },
          vulnerabilities: [],
        };
      },
      NOW,
    );
    assert.deepEqual(asked, ["browser-use==1.0.12", "playwright==1.66.1"]);
    assert.deepEqual(rows, [
      {
        status: "PASS",
        message: "browser-use 1.0.12 is the newest final release",
      },
      {
        status: "SKIP",
        message:
          "playwright 1.66.1: PyPI unreachable (fetch failed), releases and advisories not checked",
      },
    ]);
  });
});
