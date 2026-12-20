/** Flag names, value types and defaults shared by all CLI commands. */

/**
 * Flags a developer can use to describe one learning-loop scaffold.
 *
 * Kept together so strict parsing and command-specific validation expose the same authoring vocabulary.
 * The parser loads this group only as option declarations; validation still prevents other commands from accepting them.
 */
const LEARN_ARG_OPTIONS = {
  type: { type: "string" },
  title: { type: "string" },
  evidence: { type: "string", multiple: true },
  search: { type: "string", multiple: true },
  "evidence-kind": { type: "string" },
} as const;

/**
 * Flags for local scanner evidence.
 *
 * None of them carries a command line, a scanner option or a rule path, so a request cannot widen what a scan may do.
 */
export const SECURITY_ARG_OPTIONS = {
  scanner: { type: "string" },
  scope: { type: "string", multiple: true },
  history: { type: "boolean" },
  authorize: { type: "string" },
  input: { type: "string" },
} as const;

/** Strict `parseArgs` accepts these flags. Each command validates their placement and combinations. */
export const CLI_ARG_OPTIONS = {
  project: { type: "string", multiple: true },
  "expected-version": { type: "string", multiple: true },
  "fingerprint-only": { type: "boolean" },
  format: { type: "string" },
  agent: { type: "string" },
  mode: { type: "string" },
  verbose: { type: "boolean", default: false },
  output: { type: "string", short: "o" },
  all: { type: "boolean", default: false },
  limit: { type: "string" },
  harness: { type: "boolean", default: false },
  "check-drift": { type: "boolean", default: false },
  "check-content": { type: "boolean", default: false },
  "trusted-target": { type: "boolean", default: false },
  "no-audit-details": { type: "boolean", default: false },
  check: { type: "boolean", default: false },
  apply: { type: "boolean", default: false },
  "dry-run": { type: "boolean", default: false },
  "confirm-upgrade": { type: "string" },
  "migrate-state-only": { type: "boolean", default: false },
  force: { type: "boolean", default: false },
  "force-managed": { type: "boolean", default: false },
  "force-user-owned": { type: "boolean", default: false },
  "force-path": { type: "string", multiple: true },
  "update-config-version": { type: "boolean", default: false },
  "clean-deprecated": { type: "boolean", default: false },
  dev: { type: "boolean", default: false },
  draft: { type: "string" },
  "red-log": { type: "string" },
  interactive: { type: "boolean", default: false },
  name: { type: "string" },
  skill: { type: "string" },
  scenario: { type: "string" },
  strict: { type: "boolean", default: false },
  "max-active": { type: "string" },
  "band-quantiles": { type: "string" },
  category: { type: "string" },
  "session-id": { type: "string" },
  "current-session": { type: "boolean" },
  target: { type: "string" },
  "marker-sha256": { type: "string" },
  "confirm-abandoned": { type: "boolean", default: false },
  ...LEARN_ARG_OPTIONS,
  ...SECURITY_ARG_OPTIONS,
  finalize: { type: "boolean", default: false },
  "discard-open": { type: "boolean", default: false },
  "confirm-long-span": { type: "boolean", default: false },
  yes: { type: "boolean", short: "y", default: false },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
  version: { type: "boolean", short: "v", default: false },
} as const;
