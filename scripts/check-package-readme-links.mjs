#!/usr/bin/env node

/**
 * Check local inline links and images in the Markdown files npm packs. Skip fenced examples.
 * A link can work in the checkout even when its target is absent from the archive.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, posix } from "node:path";
import { pathToFileURL } from "node:url";

/** Return true when a Markdown href does not need a packed-file check. */
function isIgnoredHref(href) {
  return (
    href.length === 0 ||
    href.startsWith("#") ||
    href.startsWith("//") ||
    /^[a-z][a-z0-9+.-]*:/i.test(href)
  );
}

/** Resolve a local target from the linking document's directory in the archive. */
function normalizeMarkdownHref(rawHref, directory) {
  const trimmed = rawHref.trim();
  const href = trimmed.startsWith("<")
    ? trimmed.replace(/^<|>$/g, "")
    : (trimmed.match(/^\S+/)?.[0] ?? "");
  if (isIgnoredHref(href)) return null;

  const withoutFragment = href.split("#", 1)[0] ?? "";
  const withoutQuery = withoutFragment.split("?", 1)[0] ?? "";
  if (withoutQuery.length === 0) return null;

  // Keep absolute paths and excess parent steps visible so validation can report them.
  if (posix.isAbsolute(withoutQuery)) return withoutQuery;
  return posix.join(directory, withoutQuery);
}

/**
 * A closing fence must use the same character and be at least as long as the opening fence.
 * A shorter fence can be part of the example.
 */
function withoutFencedExamples(markdown) {
  const prose = [];
  let fence = null;
  for (const line of markdown.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (marker?.[1].startsWith(fence) && marker[2].trim() === "")
        fence = null;
    } else if (marker) {
      fence = marker[1];
    } else {
      prose.push(line);
    }
  }
  return prose.join("\n");
}

/**
 * Extract local Markdown links and images, relative to the package root.
 *
 * @param markdown - document content to scan
 * @param sourcePath - packed path of this document, defaulting to the root README
 * @returns unique link and image targets in deterministic order
 */
export function extractPackageLocalReadmeLinks(
  markdown,
  sourcePath = "README.md",
) {
  const directory = posix.dirname(sourcePath);
  const links = new Set();
  const inlineLinkPattern = /!?\[[^\]]*]\(([^)]+)\)/g;
  for (const [, href] of withoutFencedExamples(markdown).matchAll(
    inlineLinkPattern,
  )) {
    const target = normalizeMarkdownHref(href, directory);
    if (target !== null) links.add(target);
  }
  return [...links].sort();
}

/**
 * Validate one Markdown document against the package inventory.
 *
 * @param markdown - document content to scan
 * @param packedPaths - package-relative paths emitted by npm pack
 * @param sourcePath - packed path of this document, defaulting to the root README
 * @returns `links` lists local targets and `missing` lists targets outside or absent from the archive
 */
export function validatePackageReadmeLinks(
  markdown,
  packedPaths,
  sourcePath = "README.md",
) {
  const packed =
    packedPaths instanceof Set ? packedPaths : new Set(packedPaths);
  const links = extractPackageLocalReadmeLinks(markdown, sourcePath);
  const missing = links.filter(
    (target) =>
      posix.isAbsolute(target) ||
      target === ".." ||
      target.startsWith("../") ||
      !packed.has(target),
  );
  return { links, missing };
}

/**
 * Parse the `npm pack --dry-run --json` payload into package paths.
 * Throws when npm changes the JSON schema because missing `files` means the
 * link check cannot prove package contents.
 *
 * @param packJson - raw stdout from `npm pack --dry-run --json`
 * @returns the packed file paths, sorted
 * @throws {SyntaxError} when the npm output is not JSON
 * @throws {Error} when the npm pack JSON has no files array
 */
export function parsePackFileList(packJson) {
  const parsed = JSON.parse(packJson);
  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || !Array.isArray(first.files)) {
    throw new Error("npm pack JSON did not include a files array");
  }
  return first.files
    .map((entry) => entry?.path)
    .filter((path) => typeof path === "string")
    .sort();
}

/**
 * Choose how to start npm without a shell, so pack arguments never become shell syntax.
 * Windows npm is a `.cmd` shim that a shell-less spawn cannot start (`spawnSync npm ENOENT`), so run its installed Node entrypoint instead.
 *
 * @param platform - host platform; only `win32` needs the Node entrypoint
 * @param environment - process environment; npm sets `npm_execpath` for `npm run`, and `PATH` lists other install directories
 * @param nodePath - Node executable that starts `npm-cli.js`
 * @param exists - file probe, replaceable so tests can model a Windows install on any host
 * @returns the executable followed by any leading arguments
 * @throws {Error} when Windows has no installed `npm-cli.js`
 */
export function npmLaunch(
  platform = process.platform,
  environment = process.env,
  nodePath = process.execPath,
  exists = existsSync,
) {
  if (platform !== "win32") return ["npm"];
  const entry = [
    environment.npm_execpath,
    ...[dirname(nodePath), ...(environment.PATH ?? "").split(delimiter)].map(
      (directory) =>
        join(directory, "node_modules", "npm", "bin", "npm-cli.js"),
    ),
  ].find((candidate) => candidate && exists(candidate));
  if (!entry)
    throw new Error(
      "Installed npm-cli.js not found; run this check through npm or Git Bash",
    );
  return [nodePath, entry];
}

/** Spawns npm pack in dry-run mode to list files without running package scripts. */
function readPackFileList() {
  const [command, ...launchArguments] = npmLaunch();
  const output = execFileSync(
    command,
    [...launchArguments, "pack", "--dry-run", "--json", "--ignore-scripts"],
    {
      encoding: "utf-8",
      env: {
        ...process.env,
        // A literal `/tmp` path becomes a drive-root folder such as C:\tmp on Windows.
        npm_config_cache:
          process.env.npm_config_cache ?? join(tmpdir(), "goat-flow-npm-cache"),
      },
    },
  );
  return parsePackFileList(output);
}

/** Read all packed Markdown and report every broken link with its source before failing. */
function main() {
  const packed = new Set(readPackFileList());
  const failures = [];
  let linkCount = 0;
  for (const source of packed) {
    if (!/\.md$/i.test(source)) continue;
    const markdown = readFileSync(source, "utf-8");
    const { links, missing } = validatePackageReadmeLinks(
      markdown,
      packed,
      source,
    );
    linkCount += links.length;
    for (const target of missing) {
      failures.push(
        `  - ${source} references unpacked package path: ${target}`,
      );
    }
  }
  if (failures.length > 0) {
    console.error("Package Markdown link check: FAIL");
    console.error(failures.join("\n"));
    process.exit(1);
  }
  console.log(
    `Package Markdown link check: PASS (${linkCount} relative links checked against ${packed.size} packed files)`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
