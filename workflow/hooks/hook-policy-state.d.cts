/**
 * Describe policy choices shared by the Hooks page, CLI and portable launcher.
 *
 * Missing saved choices retain enabled protection; migration reviews compare explicit before/after choices.
 * A null review permits installation without asking the user to accept a policy ownership change.
 */
export type PolicyHookId = "deny-dangerous" | "deny-git-mutations";
/** Explicit saved switches. Missing entries leave protection enabled by default. */
export type PolicyChoices = Partial<Record<PolicyHookId, boolean>>;
/**
 * Narrow a hook name to the identifiers managed by the policy launcher.
 *
 * @param hookId - registration identifier supplied to the launcher
 * @returns true for a hook whose launcher consults the saved protection choices
 */
export function isPolicyHook(hookId: string): hookId is PolicyHookId;
/**
 * Resolve explicit policy choices from the project's YAML configuration.
 *
 * @param text - contents of the project's goat-flow config
 * @returns the saved choices, or an empty mapping when the document offers none
 * @throws when the YAML or policy settings are malformed, or aliases disagree
 */
export function parsePolicyChoices(text: string): PolicyChoices;
/**
 * Read policy choices from a validated config under the selected project root.
 *
 * @param projectRoot - project whose launcher configuration supplies the choices
 * @returns explicit saved choices, with an empty mapping when no config is present
 * @throws when the config cannot be trusted, read, or parsed
 */
export function readPolicyChoices(projectRoot: string): PolicyChoices;
/** Both policy switches after resolving the defaults for missing choices. */
export type EffectivePolicyChoices = Record<PolicyHookId, boolean>;
/** A hook file's before and incoming identities for an upgrade review. */
export interface PolicyOwnershipIdentity {
  path: string;
  originalIdentity: string | null;
  incomingIdentity: string | null;
}
/** Policy changes that require the project owner's approval before installation. */
export interface PolicyUpgradeReview {
  original: EffectivePolicyChoices;
  requested: EffectivePolicyChoices;
  paths: string[];
}
export const POLICY_OWNERSHIP_FILES: readonly string[];
/**
 * Include legacy ownership only while that runtime remains in the incoming package.
 *
 * @param bundledHooksRoot - incoming hook directory used to identify shipped legacy runtime
 * @param installedHooksRoot - existing hook directory considered when reviewing ownership
 * @returns paths relative to a hook directory whose ownership can affect the policy review
 */
export function policyOwnershipFiles(
  bundledHooksRoot: string,
  installedHooksRoot?: string,
): readonly string[];
/**
 * Resolve the switches shown in an upgrade review using the current runtime defaults.
 *
 * @param choices - saved or prepared choices; missing entries keep protection enabled
 * @returns explicit choices for both switches, including defaults for an empty config
 */
export function effectivePolicyChoices(
  choices: PolicyChoices,
): EffectivePolicyChoices;
/**
 * Identify a change in GitHub protection that needs the user's separate policy consent.
 *
 * @param original - saved choices; missing entries mean protection was enabled
 * @param requested - prepared choices; missing entries use enabled defaults
 *
 * @param hasPolicyInstallation - false means a fresh install has no prior ownership to migrate
 * @param files - ownership identities; empty means no files need review, and null identities mean missing files
 *
 * @returns before/after choices and affected paths, or null when no policy decision is pending
 */
export function policyUpgradeReview(
  original: PolicyChoices,
  requested: PolicyChoices,
  hasPolicyInstallation: boolean,
  files: PolicyOwnershipIdentity[],
): PolicyUpgradeReview | null;
/**
 * Check existing hooks before a public installer writes to the selected project.
 *
 * @param projectRoot - selected project whose saved protection choices must survive the upgrade
 * @param bundledHooksRoot - incoming package hooks used to compare ownership
 *
 * @returns required review, or null when installation needs no migration consent
 * @throws when config or ownership files cannot be inspected safely; installation must stop
 */
export function inspectPolicyUpgrade(
  projectRoot: string,
  bundledHooksRoot: string,
): PolicyUpgradeReview | null;
