/**
 * The goat-flow package root exports createFS and the public types below.
 * Import from the root so consumers can use the declarations shipped with npm.
 * Internal module paths may change between releases.
 */

export type {
  AgentId,
  AgentProfile,
  ProjectFacts,
  AgentFacts,
  SharedFacts,
  StackInfo,
  ReadonlyFS,
  CLIOptions,
} from "./types.js";

export { createFS } from "./facts/fs.js";
