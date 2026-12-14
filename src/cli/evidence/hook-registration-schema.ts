/**
 * Pure schema constants, types, and bounded validation for `hook.registration` envelopes.
 *
 * Kept separate from `envelope.ts` and `hook-registration.ts` so append/read validation has
 * no import cycle and every check enforces the exact bounded metadata contract.
 */
import { PROFILES } from "../detect/agents.js";
import type { AgentId } from "../types.js";

/** Fixed producer identifier recorded on every `hook.registration` envelope. */
export const HOOK_REGISTRATION_PRODUCER = "hook-registration";

/** Entry points that may record a `hook.registration` event. */
export type HookRegistrationEntryPoint =
  | "hooks-cli"
  | "dashboard-hooks"
  | "install-cli"
  | "upgrade-cli"
  | "dashboard-upgrade"
  | "registrar";

/** User-requested action that initiated a registration operation. */
export type HookRegistrationAction =
  "sync" | "enable" | "disable" | "install" | "upgrade";

/** High-level result of one registration operation after verification and claim release. */
export type HookRegistrationOutcome = "changed" | "unchanged" | "failed";

/** Observed write outcome for a single provider hook settings file. */
type HookRegistrationWriteStatus =
  "written" | "unchanged" | "same-byte-rewrite" | "not-written" | "unknown";

/** Observed file existence state before or after an operation. */
export type HookRegistrationFileState = "present" | "missing" | "unknown";

/** Bounded vocabulary of registration field names allowed in event history. */
export type HookRegistrationFieldName =
  | "command"
  | "commandWindows"
  | "args"
  | "bash"
  | "powershell"
  | "onFailure"
  | "timeout"
  | "timeoutSec"
  | "matcher"
  | "event"
  | "other";

/** Per-hook change classification inside one provider settings file. */
type HookRegistrationChangeKind = "added" | "removed" | "updated" | "moved";

/** One hook's bounded change summary inside a provider settings file. */
export interface HookRegistrationRowChange {
  hook_id: string;
  change: HookRegistrationChangeKind;
  fields: HookRegistrationFieldName[];
  moved: boolean;
}

/** One provider hook settings file's bounded observation record. */
export interface HookRegistrationFileObservation {
  path: string;
  agent: AgentId;
  write_status: HookRegistrationWriteStatus;
  before_state: HookRegistrationFileState;
  after_state: HookRegistrationFileState;
  before_sha256: string | null;
  after_sha256: string | null;
  changes: HookRegistrationRowChange[];
}

/** Caller-derived attribution context passed into hook writers; never populated from client request bodies. */
export interface HookRegistrationContext {
  actor: "cli" | "server";
  entryPoint: HookRegistrationEntryPoint;
  reviewIdentity?: string;
  onWarning?: (message: string) => void;
}

export const MAX_HOOK_REGISTRATION_CHANGES_PER_FILE = 32;
const MAX_PAYLOAD_BYTES = 16_384;
const MAX_FILES = 16;
const MAX_FIELDS_PER_CHANGE = 12;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/u;
const SLUG_PATTERN = /^[a-z0-9-]{1,64}$/u;
const OPERATION_ID_PATTERN = /^[a-z0-9-]{8,64}$/iu;

const VALID_ACTORS = new Set(["cli", "server"]);
const VALID_ENTRY_POINTS = new Set<string>([
  "hooks-cli",
  "dashboard-hooks",
  "install-cli",
  "upgrade-cli",
  "dashboard-upgrade",
  "registrar",
]);
const VALID_ACTIONS = new Set<string>([
  "sync",
  "enable",
  "disable",
  "install",
  "upgrade",
]);
const VALID_OUTCOMES = new Set<string>(["changed", "unchanged", "failed"]);
const VALID_WRITE_STATUSES = new Set<string>([
  "written",
  "unchanged",
  "same-byte-rewrite",
  "not-written",
  "unknown",
]);
const VALID_FILE_STATES = new Set<string>(["present", "missing", "unknown"]);
const VALID_CHANGE_KINDS = new Set<string>([
  "added",
  "removed",
  "updated",
  "moved",
]);

/** Bounded set of known registration field names permitted inside `changes[].fields`. */
export const KNOWN_HOOK_REGISTRATION_FIELDS =
  new Set<HookRegistrationFieldName>([
    "command",
    "commandWindows",
    "args",
    "bash",
    "powershell",
    "onFailure",
    "timeout",
    "timeoutSec",
    "matcher",
    "event",
    "other",
  ]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  "operation_id",
  "entry_point",
  "action",
  "outcome",
  "review_digest",
  "hook_id",
  "files",
]);
const ALLOWED_FILE_KEYS = new Set([
  "path",
  "agent",
  "write_status",
  "before_state",
  "after_state",
  "before_sha256",
  "after_sha256",
  "changes",
]);
const ALLOWED_CHANGE_KEYS = new Set(["hook_id", "change", "fields", "moved"]);

let agentByHookConfigPathCache: Map<string, AgentId> | null = null;

/** Build and cache the hook-config path lookup lazily so evidence imports never resolve profiles at load time. */
function getAgentByHookConfigPath(): Map<string, AgentId> {
  if (agentByHookConfigPathCache === null) {
    agentByHookConfigPathCache = new Map<string, AgentId>(
      Object.values(PROFILES).flatMap((profile) =>
        profile.hookConfigFile ? [[profile.hookConfigFile, profile.id]] : [],
      ),
    );
  }
  return agentByHookConfigPathCache;
}

/**
 * Resolve the owning agent for a known provider hook config path.
 *
 * @param relativePath - project-relative destination path
 * @returns owning AgentId, or null when the path is not a provider hook registration file
 */
export function agentForHookConfigPath(relativePath: string): AgentId | null {
  return getAgentByHookConfigPath().get(relativePath) ?? null;
}

/** Narrow an unknown value to a plain non-array JSON object. */
function isPlainRecord(
  candidate: unknown,
): candidate is Record<string, unknown> {
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    !Array.isArray(candidate)
  );
}

/** Return validation errors for any key outside an explicit allowlist so raw or surprise fields cannot slip into logs. */
function unexpectedKeyErrors(
  record: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
): string[] {
  return Object.keys(record)
    .filter((key) => !allowed.has(key))
    .map((key) => `${prefix}.${key} is not an allowed key`);
}

/** Validate one file state paired with its SHA-256 digest (hex iff present, else null). */
function validateStateDigestPair(
  state: unknown,
  digest: unknown,
  label: string,
): string[] {
  if (typeof state !== "string" || !VALID_FILE_STATES.has(state)) {
    return [`${label}_state must be present, missing, or unknown`];
  }
  if (state === "present") {
    return typeof digest === "string" && SHA256_HEX_PATTERN.test(digest)
      ? []
      : [`${label}_sha256 must be a 64-char hex digest when present`];
  }
  return digest === null
    ? []
    : [`${label}_sha256 must be null when ${label}_state is ${state}`];
}

/** Validate that `fields` holds unique bounded known field names without raw values. */
function validateFieldList(fields: unknown, prefix: string): string[] {
  if (!Array.isArray(fields)) return [`${prefix}.fields must be an array`];
  if (fields.length > MAX_FIELDS_PER_CHANGE) {
    return [`${prefix}.fields exceeds max length ${MAX_FIELDS_PER_CHANGE}`];
  }
  const seen = new Set<string>();
  // Reject duplicates or unknown keys because field lists must stay bounded and never carry arbitrary strings.
  for (const field of fields) {
    if (
      typeof field !== "string" ||
      !KNOWN_HOOK_REGISTRATION_FIELDS.has(field as HookRegistrationFieldName) ||
      seen.has(field)
    ) {
      return [`${prefix}.fields must contain unique known field names`];
    }
    seen.add(field);
  }
  return [];
}

const NON_MOVABLE_CHANGE_KINDS = new Set(["added", "removed"]);

/** Check that row change kind, moved flag, and changed-field list do not contradict each other. */
function rowChangeCoherenceErrors(
  entry: Record<string, unknown>,
  prefix: string,
): string[] {
  const hasFields = Array.isArray(entry.fields) && entry.fields.length > 0;
  const change = String(entry.change);
  const errors: string[] = [];
  if (change === "moved" && entry.moved !== true) {
    errors.push(`${prefix} change=moved requires moved=true`);
  }
  if (NON_MOVABLE_CHANGE_KINDS.has(change) && entry.moved === true) {
    errors.push(`${prefix} change=${change} cannot set moved=true`);
  }
  if (change === "updated" && !hasFields) {
    errors.push(`${prefix}.fields must be non-empty when change=updated`);
  }
  if (change !== "updated" && hasFields) {
    errors.push(`${prefix}.fields must be empty when change=${change}`);
  }
  return errors;
}

/**
 * Validate one bounded row-change entry so event history stays free of raw commands or unbounded keys.
 *
 * @param entry - candidate row-change record from `payload.files[i].changes`
 * @param prefix - JSON path prefix used in error messages
 * @returns validation error strings; empty means the row change is valid
 */
function validateRowChange(entry: unknown, prefix: string): string[] {
  if (!isPlainRecord(entry)) return [`${prefix} must be an object`];
  const errors = unexpectedKeyErrors(entry, ALLOWED_CHANGE_KEYS, prefix);
  if (typeof entry.hook_id !== "string" || !SLUG_PATTERN.test(entry.hook_id)) {
    errors.push(`${prefix}.hook_id must be a bounded lowercase slug`);
  }
  if (
    typeof entry.change !== "string" ||
    !VALID_CHANGE_KINDS.has(entry.change)
  ) {
    errors.push(`${prefix}.change must be added, removed, updated, or moved`);
  }
  if (typeof entry.moved !== "boolean") {
    errors.push(`${prefix}.moved must be a boolean`);
  }
  const fieldErrors = validateFieldList(entry.fields, prefix);
  return [
    ...errors,
    ...fieldErrors,
    ...(fieldErrors.length === 0
      ? rowChangeCoherenceErrors(entry, prefix)
      : []),
  ];
}

/** Check whether a `same-byte-rewrite` entry preserves identical present digests and zero row changes. */
function sameByteRewriteErrors(
  entry: Record<string, unknown>,
  prefix: string,
  hasChanges: boolean,
): string[] {
  const errors: string[] = [];
  const digestsMatch =
    entry.before_state === "present" &&
    entry.after_state === "present" &&
    entry.before_sha256 === entry.after_sha256;
  if (!digestsMatch) {
    errors.push(
      `${prefix} same-byte-rewrite requires identical present before/after digests`,
    );
  }
  if (hasChanges) {
    errors.push(`${prefix}.changes must be empty for same-byte-rewrite`);
  }
  return errors;
}

/** Check whether a `written` entry has a present post-write state and differs from any known present pre-state digest. */
function writtenObservationErrors(
  entry: Record<string, unknown>,
  prefix: string,
): string[] {
  const errors: string[] = [];
  if (entry.after_state !== "present") {
    errors.push(`${prefix} write_status=written requires after_state=present`);
  }
  if (
    entry.before_state === "present" &&
    entry.after_state === "present" &&
    entry.before_sha256 === entry.after_sha256
  ) {
    errors.push(
      `${prefix} write_status=written cannot have identical present before/after digests`,
    );
  }
  return errors;
}

/** Return whether a file observation records any write, unknown state, or row change. */
function contradictsUnchangedOutcome(
  entry: Record<string, unknown>,
  hasChanges: boolean,
): boolean {
  return (
    entry.write_status === "written" ||
    entry.write_status === "same-byte-rewrite" ||
    entry.write_status === "unknown" ||
    entry.after_state === "unknown" ||
    hasChanges
  );
}

/** Return whether a file observation's write status or unknown baseline forbids attributed row changes. */
function forbidsAttributedChanges(entry: Record<string, unknown>): boolean {
  return (
    entry.write_status === "not-written" ||
    entry.write_status === "unchanged" ||
    entry.write_status === "unknown" ||
    entry.before_state === "unknown"
  );
}

/**
 * Check consistency between one file entry's `write_status`, before/after digests, `changes`, and outer `outcome`.
 * Kept separate because event readers rely on cross-field consistency to prevent silent partial-write attribution.
 */
function validateFileOutcomeConsistency(
  entry: Record<string, unknown>,
  prefix: string,
  outcome: unknown,
): string[] {
  const errors: string[] = [];
  const hasChanges = Array.isArray(entry.changes) && entry.changes.length > 0;
  // Untouched or uncertain files cannot claim attributed registration changes on behalf of this operation.
  if (hasChanges && forbidsAttributedChanges(entry)) {
    errors.push(
      `${prefix}.changes must be empty when write_status is ${String(entry.write_status)} and before_state is ${String(entry.before_state)}`,
    );
  }
  // A written file must end present with bytes that differ from a known present pre-state.
  if (entry.write_status === "written") {
    errors.push(...writtenObservationErrors(entry, prefix));
  }
  // A same-byte rewrite must preserve both presence and identical digests with zero semantic row changes.
  if (entry.write_status === "same-byte-rewrite") {
    errors.push(...sameByteRewriteErrors(entry, prefix, hasChanges));
  }
  // An unchanged operation outcome cannot hide any written, rewritten, unknown, or mutated file.
  if (
    outcome === "unchanged" &&
    contradictsUnchangedOutcome(entry, hasChanges)
  ) {
    errors.push(`${prefix} contradicts outcome=unchanged`);
  }
  return errors;
}

/**
 * Validate one file observation entry inside `payload.files` against provider paths, digests, and change bounds.
 *
 * @param entry - candidate file observation object
 * @param prefix - JSON path prefix used in validation errors
 * @param outcome - outer operation outcome checked for consistency
 * @returns validation error strings; empty means the file observation is valid
 */
function validateFileObservation(
  entry: unknown,
  prefix: string,
  outcome: unknown,
): string[] {
  if (!isPlainRecord(entry)) return [`${prefix} must be an object`];
  const errors = unexpectedKeyErrors(entry, ALLOWED_FILE_KEYS, prefix);
  const expectedAgent =
    typeof entry.path === "string" ? agentForHookConfigPath(entry.path) : null;
  if (!expectedAgent) {
    errors.push(`${prefix}.path must be a known provider hook config path`);
  } else if (entry.agent !== expectedAgent) {
    errors.push(`${prefix}.agent must match owning provider ${expectedAgent}`);
  }
  if (
    typeof entry.write_status !== "string" ||
    !VALID_WRITE_STATUSES.has(entry.write_status)
  ) {
    errors.push(`${prefix}.write_status is invalid`);
  }
  errors.push(
    ...validateStateDigestPair(
      entry.before_state,
      entry.before_sha256,
      `${prefix}.before`,
    ),
    ...validateStateDigestPair(
      entry.after_state,
      entry.after_sha256,
      `${prefix}.after`,
    ),
  );
  if (!Array.isArray(entry.changes)) {
    errors.push(`${prefix}.changes must be an array`);
  } else if (entry.changes.length > MAX_HOOK_REGISTRATION_CHANGES_PER_FILE) {
    errors.push(
      `${prefix}.changes exceeds max length ${MAX_HOOK_REGISTRATION_CHANGES_PER_FILE}`,
    );
  } else {
    errors.push(
      ...entry.changes.flatMap((change, index) =>
        validateRowChange(change, `${prefix}.changes[${index}]`),
      ),
    );
  }
  return [...errors, ...validateFileOutcomeConsistency(entry, prefix, outcome)];
}

/** Return whether an optional string field is absent or matches the required bounded pattern. */
function isValidOptionalPattern(candidate: unknown, pattern: RegExp): boolean {
  return (
    candidate === undefined ||
    (typeof candidate === "string" && pattern.test(candidate))
  );
}

/** Return whether a required scalar field is a string present in an allowed vocabulary set. */
function isInVocabulary(
  candidate: unknown,
  allowed: ReadonlySet<string>,
): boolean {
  return typeof candidate === "string" && allowed.has(candidate);
}

/**
 * Validate scalar top-level metadata fields on a `hook.registration` payload so unbounded strings,
 * raw tokens, or unknown actions cannot bypass the local event budget.
 */
function validateTopLevelFields(payload: Record<string, unknown>): string[] {
  const errors = unexpectedKeyErrors(
    payload,
    ALLOWED_TOP_LEVEL_KEYS,
    "payload",
  );
  if (
    typeof payload.operation_id !== "string" ||
    !OPERATION_ID_PATTERN.test(payload.operation_id)
  ) {
    errors.push("payload.operation_id must be an 8-64 character identifier");
  }
  if (!isInVocabulary(payload.entry_point, VALID_ENTRY_POINTS)) {
    errors.push("payload.entry_point is invalid");
  }
  if (!isInVocabulary(payload.action, VALID_ACTIONS)) {
    errors.push("payload.action is invalid");
  }
  if (!isInVocabulary(payload.outcome, VALID_OUTCOMES)) {
    errors.push("payload.outcome is invalid");
  }
  if (!isValidOptionalPattern(payload.review_digest, SHA256_HEX_PATTERN)) {
    errors.push("payload.review_digest must be a 64-char hex digest");
  }
  if (!isValidOptionalPattern(payload.hook_id, SLUG_PATTERN)) {
    errors.push("payload.hook_id must be a bounded lowercase slug");
  }
  return errors;
}

/** Check that `outcome === "changed"` is supported by at least one changed file and zero unknown states. */
function validateChangedOutcomeSummary(files: unknown[]): string[] {
  const anyChanged = files.some(
    (file) =>
      isPlainRecord(file) &&
      (file.write_status === "written" ||
        file.write_status === "same-byte-rewrite" ||
        (Array.isArray(file.changes) && file.changes.length > 0)),
  );
  const anyUnknown = files.some(
    (file) =>
      isPlainRecord(file) &&
      (file.write_status === "unknown" || file.after_state === "unknown"),
  );
  return anyChanged && !anyUnknown
    ? []
    : [
        "payload.outcome=changed requires at least one written/changed file and no unknown writes",
      ];
}

/**
 * Validate a `hook.registration` envelope on both append and read so oversized,
 * malformed, or raw-content records cannot enter or survive event history.
 *
 * @param envelope - candidate runtime envelope carrying `producer`, `actor`, and `payload`
 * @returns validation error strings; empty means the envelope satisfies the bounded contract
 */
export function validateHookRegistrationEnvelope(envelope: {
  producer: string;
  actor: string;
  payload?: unknown;
}): string[] {
  const errors: string[] = [];
  if (envelope.producer !== HOOK_REGISTRATION_PRODUCER) {
    errors.push(`producer must be ${HOOK_REGISTRATION_PRODUCER}`);
  }
  if (!VALID_ACTORS.has(envelope.actor)) {
    errors.push("hook.registration actor must be cli or server");
  }
  const payload = envelope.payload;
  if (!isPlainRecord(payload)) {
    return [...errors, "hook.registration requires an object payload"];
  }
  if (Buffer.byteLength(JSON.stringify(payload), "utf8") > MAX_PAYLOAD_BYTES) {
    errors.push(
      `hook.registration payload exceeds ${MAX_PAYLOAD_BYTES} byte budget`,
    );
  }
  errors.push(...validateTopLevelFields(payload));
  if (!Array.isArray(payload.files)) {
    return [...errors, "payload.files must be an array"];
  }
  if (payload.files.length > MAX_FILES) {
    errors.push(`payload.files exceeds max length ${MAX_FILES}`);
  }
  payload.files.forEach((file, index) => {
    errors.push(
      ...validateFileObservation(
        file,
        `payload.files[${index}]`,
        payload.outcome,
      ),
    );
  });
  if (payload.outcome === "changed") {
    errors.push(...validateChangedOutcomeSummary(payload.files));
  }
  return errors;
}
