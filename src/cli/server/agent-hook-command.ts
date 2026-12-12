/**
 * Builds and recognizes exact commands registered in coding-agent hook config.
 *
 * Use when setup installs, syncs, or checks the command a user's provider runs.
 * It owns launch commands, root discovery, matchers, and timeouts; config writers own reading and changing the user's files.
 */
import { PROFILES } from "../detect/agents.js";
import type { AgentId, AgentProfile } from "../types.js";
import type { HookSpec } from "./hooks-registry.js";

const HOOK_LAUNCH_MODE_PART_COUNT = 6; // Contract: host, response, result, event, adapter, deadline.
type HookResponseKind = "policy" | "gruff" | "post-turn" | "timing";

/** Provider-neutral event names embedded in versioned launcher identities. */
const CANONICAL_HOOK_EVENTS: Record<HookSpec["event"], string> = {
  PreToolUse: "pre-tool",
  PostToolUse: "post-tool",
  Stop: "turn-stop",
};

/** Keyed JSON object safe for reading agent hook configuration fields. */
export type AgentHookJsonObject = Record<string, unknown>;

/** Retired deny script names setup still recognizes and removes by exact token. */
export const LEGACY_DENY_DANGEROUS_SCRIPT_NAMES = [
  "guard-common.sh",
  "guard-destructive-shell.sh",
  "guard-secret-paths.sh",
  "guard-repository-writes.sh",
  "guardrails-self-test.sh",
  "deny-dangerous.self-test.sh",
];

/** Retired Antigravity deny ids setup still removes during migration. */
export const LEGACY_DENY_DANGEROUS_HOOK_IDS = [
  "guard-destructive-shell",
  "guard-secret-paths",
  "guard-repository-writes",
];

/**
 * Recognize the keyed JSON shape used by user hook configuration.
 * Use before reading unknown parsed values; null, arrays, and primitives return false.
 *
 * @param candidate - parsed config value; null or empty primitives are not keyed objects
 * @returns true for a non-null, non-array object; false keeps unsafe values unread
 */
export function isAgentHookJsonObject(
  candidate: unknown,
): candidate is AgentHookJsonObject {
  return (
    candidate !== null &&
    typeof candidate === "object" &&
    Array.isArray(candidate) === false
  );
}

/**
 * Build the hook path written into an agent's managed configuration.
 * Use when setup enables a hook; empty path parts would produce an unusable registration.
 *
 * @param hooksDirectory - project hook folder shown in config; empty means no valid managed location
 * @param hookScriptName - script the agent should run; empty means the registration cannot identify a hook
 * @returns normalized project-relative path; never empty when registry metadata is valid
 */
function commandPath(hooksDirectory: string, hookScriptName: string): string {
  return `${hooksDirectory}/${hookScriptName}`.replace(/\/+/gu, "/");
}

/**
 * Choose the unavailable-hook response understood by the active agent host.
 * Use when setup writes a launcher so startup failures remain visible without corrupting host protocol.
 *
 * @param hookResponseMode - host protocol for this hook; empty or unknown uses fail-closed policy text
 * @returns Node source for the host response; never empty because every hook needs a failure outcome
 */
function unavailableHookResponseProgram(hookResponseMode: string): string {
  const responseModeParts = hookResponseMode.split(":");
  const hasNamespacedResponseMode =
    responseModeParts.length === HOOK_LAUNCH_MODE_PART_COUNT;
  const providerIdentifier = hasNamespacedResponseMode
    ? responseModeParts[0]
    : hookResponseMode;
  const responseKind = hasNamespacedResponseMode
    ? responseModeParts[1]
    : hookResponseMode;
  // Optional timing advice exits silently when its launcher cannot start, so the agent's tool call proceeds.
  if (responseKind === "timing-codex" || responseKind === "timing-claude")
    return "const reportUnavailable=()=>process.exit(0);";
  // Optional Gruff feedback fails soft so a missing analyzer shell never blocks the user's edit.
  if (responseKind === "gruff") {
    return "const reportUnavailable=(reason)=>{process.stderr.write('gruff-code-quality: hook unavailable: '+reason+'; skipped.'+lineBreak);process.exit(0);};";
  }
  // Post-turn safety cannot claim a completed scan when its launcher never started.
  if (responseKind === "post-turn") {
    // Claude's bootstrap must handle broken dependencies before the shared launcher can read Stop input.
    if (hookResponseMode === "post-turn") {
      return [
        "const reportUnavailable=(reason)=>{",
        "let finished=false;let timer;const chunks=[];let bytes=0;",
        "const finish=(canEnd)=>{if(finished)return;finished=true;clearTimeout(timer);process.stderr.write('post-turn-safety: hook unavailable: '+reason+'.'+lineBreak);if(canEnd)process.stderr.write('post-turn-safety: ending repeated Stop after launcher infrastructure failure; no clean scan was recorded.'+lineBreak);process.exit(canEnd?0:2);};",
        // A broken bootstrap spends at most one second and one MiB reading re-entry context; normal launches keep stdin untouched.
        "timer=setTimeout(()=>finish(false),1000);",
        "if(process.stdin.readableEnded||process.stdin.destroyed)return finish(false);",
        "process.stdin.on('data',(chunk)=>{const buffer=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);bytes+=buffer.length;if(bytes>1048576)return finish(false);chunks.push(buffer);});",
        "process.stdin.once('error',()=>finish(false));",
        "process.stdin.once('end',()=>{try{const payload=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));finish(payload!==null&&payload.hook_event_name==='Stop'&&typeof payload.session_id==='string'&&payload.session_id.trim().length>0&&Buffer.byteLength(payload.session_id)<=512&&payload.stop_hook_active===true);}catch{finish(false);}});",
        "};",
      ].join("");
    }
    return "const reportUnavailable=(reason)=>{process.stderr.write('post-turn-safety: hook unavailable: '+reason+'.'+lineBreak);process.exit(2);};";
  }
  // Antigravity expects a deny decision on stdout and treats the host response as handled.
  if (providerIdentifier === "antigravity") {
    return "const reportUnavailable=(reason)=>{process.stdout.write(JSON.stringify({decision:'deny',reason:'Policy hook unavailable: '+path.basename(hookScriptPath||'unknown hook')+': '+reason+'.'})+lineBreak);process.exit(0);};";
  }
  // Copilot expects its own permission-decision fields when the policy hook cannot start.
  if (providerIdentifier === "copilot") {
    return "const reportUnavailable=(reason)=>{process.stdout.write(JSON.stringify({permissionDecision:'deny',permissionDecisionReason:'Policy hook unavailable: '+path.basename(hookScriptPath||'unknown hook')+': '+reason+'.'})+lineBreak);process.exit(0);};";
  }
  // Safety hooks default to a visible fail-closed response instead of allowing an unchecked command.
  return "const reportUnavailable=(reason)=>{process.stderr.write('BLOCKED: Policy hook unavailable: '+path.basename(hookScriptPath||'unknown hook')+': '+reason+'.'+lineBreak);process.exit(2);};";
}

/**
 * Shared opening source for both generated bootstraps: imports, operand reads, and failure responder.
 * Use so the legacy and structured launchers read identical registration operands.
 *
 * @param unavailableResponseProgram - provider failure responder source; never empty
 * @returns ordered source fragments; never empty because every bootstrap needs its operands
 */
function bootstrapPreludeFragments(
  unavailableResponseProgram: string,
): string[] {
  return [
    "const childProcess=require('node:child_process');",
    "const filesystem=require('node:fs');",
    "const path=require('node:path');",
    "const hookScriptPath=process.argv[1];",
    "const responseMode=process.argv[2];",
    "const rootEnvironmentName=process.argv[3];",
    "const registrationPath=process.argv[4];",
    "const bashLauncherRelativePath=process.argv[5];",
    "const lineBreak=String.fromCharCode(10);",
    unavailableResponseProgram,
    "const isPlainObject=(value)=>value!==null&&typeof value==='object'&&!Array.isArray(value);",
    "const normalizeOperand=(value)=>path.normalize(value).replaceAll('\\\\','/').replace(/^\\.\\//u,'');",
    "const commandOperands=(command)=>{const tokens=command.match(/\"(?:\\\\.|[^\"\\\\])*\"|'[^']*'|\\S+/gu)||[];return tokens.map((token)=>{if(token.startsWith('\"')){try{return JSON.parse(token);}catch{return '';}}if(token.startsWith(\"'\"))return token.slice(1,-1);return token;});};",
    "const commandNamesOperands=(command)=>{const normalized=commandOperands(command).map(normalizeOperand);return normalized.includes(normalizeOperand(hookScriptPath))&&normalized.includes(normalizeOperand(bashLauncherRelativePath));};",
  ];
}

// ADR-053 freezes deferred provider registrations until exact delivery is captured.
// Keep this recognizer byte-identical to the legacy registration contract.
const LEGACY_REGISTRATION_RECOGNITION_FRAGMENT =
  "const registrationNamesOperands=(value)=>{if(Array.isArray(value))return value.some(registrationNamesOperands);if(!isPlainObject(value))return false;for(const [key,nested] of Object.entries(value)){if((key==='command'||key==='bash'||key==='powershell')&&typeof nested==='string'&&commandNamesOperands(nested))return true;if((Array.isArray(nested)||isPlainObject(nested))&&registrationNamesOperands(nested))return true;}return false;};";

// Recognize argv operands as well as shell commands so setup can find projects with structured hook registrations.
const STRUCTURED_REGISTRATION_RECOGNITION_FRAGMENTS = [
  "const argsNameOperands=(argumentValues)=>{const normalized=argumentValues.filter((argumentValue)=>typeof argumentValue==='string').map(normalizeOperand);return normalized.includes(normalizeOperand(hookScriptPath))&&normalized.includes(normalizeOperand(bashLauncherRelativePath));};",
  "const registrationNamesOperands=(value)=>{if(Array.isArray(value))return value.some(registrationNamesOperands);if(!isPlainObject(value))return false;for(const [key,nested] of Object.entries(value)){if((key==='command'||key==='bash'||key==='powershell')&&typeof nested==='string'&&commandNamesOperands(nested))return true;if(key==='args'&&Array.isArray(nested)&&argsNameOperands(nested))return true;if((Array.isArray(nested)||isPlainObject(nested))&&registrationNamesOperands(nested))return true;}return false;};",
];

// Root discovery runs before the managed launcher, so it must carry its own time and output bounds.
const BOUNDED_GIT_ROOT_LOOKUP_FRAGMENT =
  "const gitRootLookup=childProcess.spawnSync('git',['rev-parse','--show-toplevel'],{encoding:'utf8',timeout:2000,maxBuffer:65536,windowsHide:true,killSignal:'SIGKILL'});";

/**
 * Build project discovery after defining the registration recognizer; both bootstraps must choose the same managed root.
 *
 * ADR-053 searches Git root, real cwd ancestors, then the approved environment fallback; corrupt managed roots stop the launch.
 * ADR-066 makes Claude Gruff prefer the provider project and skip unregistered script copies, preserving feedback after an agent changes directory.
 *
 * @param rootRule - `shared` for the ADR-053 contract; `provider-project-first` for Claude's Gruff handler
 * @returns ordered source fragments ending with the validated launcher path; never empty
 */
function rootDiscoveryFragments(
  rootRule: "shared" | "provider-project-first" = "shared",
): string[] {
  const providerRootStep =
    "if(selected.state!=='complete'&&rootEnvironmentName!=='-'&&process.env[rootEnvironmentName]){const inspected=inspectOnce(process.env[rootEnvironmentName]);if(inspected.state==='corrupt')reportUnavailable('managed root incomplete');if(inspected.state==='complete')selected=inspected;}";
  // Gruff's entry must not follow `cd`: a registration decides relevance, and the provider project is tried before the cwd's Git root.
  if (rootRule === "provider-project-first") {
    // Reorder root-selection fragments so Claude Gruff stays attached to its provider project after an agent changes directory.
    return rootDiscoveryFragments()
      .map((fragment) =>
        fragment.replace(
          "const relevant=scriptSeen||registered;",
          "const relevant=registered;",
        ),
      )
      .flatMap((fragment) => {
        // Defer Git discovery until the provider project has had the first chance to establish scope.
        if (fragment.startsWith("const gitRootLookup=")) return [];
        // Remove the environment fallback from its old position before inserting it ahead of Git lookup.
        if (fragment === providerRootStep) return [];
        // Begin with provider project discovery immediately after creating the selection state.
        if (fragment === "let selected={state:'none',root:''};") {
          return [fragment, providerRootStep];
        }
        // Git remains a fallback only when the provider project supplied no complete managed install.
        if (fragment.startsWith("if(gitRootLookup.status===0")) {
          return [
            `if(selected.state!=='complete'){${BOUNDED_GIT_ROOT_LOOKUP_FRAGMENT}if(gitRootLookup.status===0&&gitRootLookup.stdout.trim()){const inspected=inspectOnce(gitRootLookup.stdout.trim());if(inspected.state==='corrupt')reportUnavailable('managed root incomplete');if(inspected.state==='complete')selected=inspected;}}`,
          ];
        }
        return [fragment];
      });
  }
  return [
    "const realDirectory=(candidate)=>{try{const absolute=path.resolve(candidate);const entry=filesystem.lstatSync(absolute);if(entry.isSymbolicLink()||!entry.isDirectory())return '';const real=filesystem.realpathSync(absolute);return filesystem.lstatSync(real).isDirectory()?real:'';}catch{return '';}};",
    "const containedRelativePath=(relativePath)=>{if(!relativePath||path.isAbsolute(relativePath))return '';const normalized=path.normalize(relativePath);return normalized==='..'||normalized.startsWith('..'+path.sep)?'':normalized;};",
    "const managedEntryExists=(root,relativePath)=>{const normalized=containedRelativePath(relativePath);if(!normalized)return false;try{filesystem.lstatSync(path.join(root,normalized));return true;}catch{return false;}};",
    "const managedRegularFile=(root,relativePath)=>{const normalized=containedRelativePath(relativePath);if(!normalized)return '';const parts=normalized.split(path.sep).filter(Boolean);let current=root;try{for(let index=0;index<parts.length;index+=1){current=path.join(current,parts[index]);const entry=filesystem.lstatSync(current);if(entry.isSymbolicLink())return '';if(index<parts.length-1&&!entry.isDirectory())return '';if(index===parts.length-1&&(!entry.isFile()||entry.nlink!==1))return '';}const real=filesystem.realpathSync(current);const relative=path.relative(root,real);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))return '';return real;}catch{return '';}};",
    "const inspectCandidate=(candidate)=>{const root=realDirectory(candidate);if(!root)return {state:'none',root:''};const scriptSeen=managedEntryExists(root,hookScriptPath);const registration=managedRegularFile(root,registrationPath);let registered=false;if(registration){try{const parsed=JSON.parse(filesystem.readFileSync(registration,'utf8'));registered=isPlainObject(parsed)&&registrationNamesOperands(parsed);}catch{registered=false;}}const relevant=scriptSeen||registered;if(!relevant)return {state:'none',root};const launcher=managedRegularFile(root,bashLauncherRelativePath);const script=managedRegularFile(root,hookScriptPath);return registered&&launcher&&script?{state:'complete',root}:{state:'corrupt',root};};",
    "const visited=new Set();",
    "const inspectOnce=(candidate)=>{const root=realDirectory(candidate);if(!root||visited.has(root))return {state:'none',root};visited.add(root);return inspectCandidate(root);};",
    BOUNDED_GIT_ROOT_LOOKUP_FRAGMENT,
    "let selected={state:'none',root:''};",
    "if(gitRootLookup.status===0&&gitRootLookup.stdout.trim()){selected=inspectOnce(gitRootLookup.stdout.trim());if(selected.state==='corrupt')reportUnavailable('managed root incomplete');}",
    "let ancestor=realDirectory(process.cwd());",
    "while(selected.state!=='complete'&&ancestor){const inspected=inspectOnce(ancestor);if(inspected.state==='corrupt')reportUnavailable('managed root incomplete');if(inspected.state==='complete'){selected=inspected;break;}const parent=path.dirname(ancestor);if(parent===ancestor)break;ancestor=parent;}",
    providerRootStep,
    "if(selected.state!=='complete')reportUnavailable('managed root unavailable');",
    "const projectRoot=selected.root;",
    "const bashLauncherPath=path.join(projectRoot,containedRelativePath(bashLauncherRelativePath));",
  ];
}

// Deferred providers keep launching the validated hook through a second Node process.
const LEGACY_SPAWN_TAIL_FRAGMENTS = [
  "const hookResult=childProcess.spawnSync(process.execPath,[bashLauncherPath,hookScriptPath,responseMode],{cwd:projectRoot,stdio:'inherit'});",
  "/* A startup error or absent status means the user's hook never produced a trustworthy result. */",
  "if(hookResult.error||!Number.isInteger(hookResult.status))reportUnavailable('managed launcher could not start');",
  "process.exit(hookResult.status);",
];

// The structured bootstrap loads the shipped launcher in-process; missing, corrupt,
// or API-invalid downstream code becomes the provider's unavailable response.
const STRUCTURED_IMPORT_TAIL_FRAGMENTS = [
  "import(require('node:url').pathToFileURL(bashLauncherPath).href).then((launcherModule)=>{",
  "/* Downstream code without the launcher API cannot be trusted to guard the user's command. */",
  "if(typeof launcherModule.runHookNative!=='function')reportUnavailable('managed launcher API mismatch');",
  "return launcherModule.runHookNative(hookScriptPath,responseMode,{root:projectRoot});",
  "}).then((hookStatus)=>{",
  "/* A non-numeric result means the user's hook never produced a trustworthy decision. */",
  "if(!Number.isInteger(hookStatus))reportUnavailable('managed launcher returned no result');",
  "process.exit(hookStatus);",
  "}).catch(()=>reportUnavailable('managed launcher could not start'));",
];

/**
 * Build shell-neutral Node source that finds the user's project before starting its managed Node hook.
 * Use in generated agent configs so PowerShell, cmd, and POSIX shells share one launch path.
 *
 * @param hookResponseMode - host response selected for this hook; empty uses fail-closed policy behavior
 * @returns portable `node -e` source; never empty because it becomes the registered hook command
 */
function hookLaunchBootstrap(hookResponseMode: string): string {
  const unavailableResponseProgram =
    unavailableHookResponseProgram(hookResponseMode);
  return [
    ...bootstrapPreludeFragments(unavailableResponseProgram),
    LEGACY_REGISTRATION_RECOGNITION_FRAGMENT,
    ...rootDiscoveryFragments(),
    ...LEGACY_SPAWN_TAIL_FRAGMENTS,
  ].join("");
}

/**
 * Generate the bootstrap installed in .goat-flow/hooks/ and referenced by Antigravity's .agents/hooks.json.
 * If the shared launcher cannot start, the bootstrap must answer the host itself.
 *
 * @returns Node source ending in a newline; setup writes this non-empty source as the runnable bootstrap
 */
export function antigravityHookBootstrapSource(): string {
  // Customize startup failures here so the inline commands installed for other agents keep their original text.
  const launcher = hookLaunchBootstrap("antigravity").replace(
    "const reportUnavailable=(reason)=>{",
    [
      "const reportUnavailable=(reason)=>{",
      "if(responseMode==='timing-antigravity'||responseMode.startsWith('antigravity:gruff:')){process.stderr.write(reason+lineBreak);process.stdout.write('{}'+lineBreak);process.exit(0);}",
      "if(responseMode.startsWith('antigravity:post-turn:')){process.stderr.write('post-turn-safety: hook unavailable: '+reason+'. No clean scan was recorded.'+lineBreak);process.exit(2);}",
    ].join(""),
  );
  return (
    "// Antigravity hook bootstrap, written by scripts/generate-managed-hook-desired-state.mjs: checks the hook registration and\n" +
    "// project root named in its arguments, then starts the managed hook launcher.\n" +
    "process.argv.splice(1,1);" +
    "if(process.argv[2]?.startsWith('antigravity:post-turn:'))process.env.GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES??='4194304';" +
    launcher +
    "\n"
  );
}

/**
 * Build the structured `-e` source registered as one exec-form argv element.
 * Use for approved argv handlers to preserve root selection while loading the shipped launcher in-process.
 *
 * @param hookResponseMode - host response selected for this hook; empty uses fail-closed policy behavior
 * @returns structured bootstrap source; never empty because it becomes args[1] of the handler
 */
function structuredHookLaunchBootstrap(hookResponseMode: string): string {
  const unavailableResponseProgram =
    unavailableHookResponseProgram(hookResponseMode);
  // Only the Gruff edit hook resolves its entry from the provider project (ADR-066); policy and Stop handlers keep the shared contract.
  const responseModeParts = hookResponseMode.split(":");
  const responseKind =
    responseModeParts.length === HOOK_LAUNCH_MODE_PART_COUNT
      ? responseModeParts[1]
      : hookResponseMode;
  const rootRule =
    responseKind === "gruff" ? "provider-project-first" : "shared";
  const fragments = [
    ...bootstrapPreludeFragments(unavailableResponseProgram),
    ...STRUCTURED_REGISTRATION_RECOGNITION_FRAGMENTS,
    ...rootDiscoveryFragments(rootRule),
    ...STRUCTURED_IMPORT_TAIL_FRAGMENTS,
  ];
  // A Claude startup refusal waits for bounded Stop input; return from the bootstrap instead of continuing root discovery.
  if (hookResponseMode === "post-turn") {
    const program = fragments
      .map((fragment) =>
        fragment.replaceAll(
          ")reportUnavailable(",
          ")return reportUnavailable(",
        ),
      )
      .join("");
    return (
      "(async()=>{" +
      program +
      "})().catch(()=>{process.stderr.write('post-turn-safety: hook unavailable: bootstrap failed.'+String.fromCharCode(10));process.exit(2);});"
    );
  }
  return fragments.join("");
}

/**
 * Choose the user-facing failure category for one managed hook.
 * Use before provider protocol selection so optional feedback stays non-blocking.
 *
 * @param spec - hook being registered; an unknown id uses fail-closed policy behavior
 * @returns policy, timing, Gruff, or post-turn category; never empty
 */
function hookResponseKind(spec: HookSpec): HookResponseKind {
  // Milestone timing is optional advice, so an unavailable launcher exits quietly instead of blocking the tool call.
  if (spec.id === "milestone-timing") return "timing";
  // Gruff is optional feedback, so unavailable execution is shown as a non-blocking skip.
  if (spec.id === "gruff-code-quality") return "gruff";
  // Post-turn safety must return a failing scan outcome instead of a permission payload.
  if (spec.id === "post-turn-safety") return "post-turn";
  return "policy";
}

/**
 * Select the response mode used by hooks that predate the versioned result envelope.
 * Use so existing users retain the exact host protocol their agent understands.
 *
 * @param agentId - selected provider; empty ids cannot pass setup validation
 * @param responseKind - user-facing hook category; never empty
 * @returns legacy response mode; never empty
 */
function legacyHookLaunchMode(
  agentId: AgentId,
  responseKind: HookResponseKind,
): string {
  // Timing advice names its provider; the launcher and unavailable response recognize the registered timing modes.
  if (responseKind === "timing") return "timing-" + agentId;
  // Feedback and Stop hooks keep their category-specific unavailable message on every host.
  if (responseKind !== "policy") return responseKind;
  // Antigravity requires its decision JSON shape for legacy command admission.
  if (agentId === "antigravity") return "antigravity";
  // Copilot requires permission-decision fields for legacy pre-tool output.
  if (agentId === "copilot") return "copilot";
  return "policy";
}

/**
 * Select the response protocol the user's agent understands for one hook.
 * Use while writing config; an unknown combination falls back to the safety-policy protocol.
 *
 * @param agentId - selected agent; empty is impossible after setup request validation
 * @param spec - hook being registered; missing metadata is rejected by the registry before this call
 * @returns response mode consumed by the launcher; never empty
 */
function hookLaunchMode(agentId: AgentId, spec: HookSpec): string {
  const responseKind = hookResponseKind(spec);
  const deliveryContract =
    spec.providerDeliveryContracts?.[agentId] ?? spec.deliveryContract;
  // Legacy hooks keep installed command parity until their detector and installer migrate together.
  if (!deliveryContract || deliveryContract.resultProtocol === "legacy") {
    return legacyHookLaunchMode(agentId, responseKind);
  }

  return [
    agentId,
    responseKind,
    deliveryContract.resultProtocol,
    CANONICAL_HOOK_EVENTS[spec.event],
    deliveryContract.adapterVersion,
    deliveryContract.launcherDeadlineMs,
  ].join(":");
}

/**
 * Check whether this host owns the timeout field proven for one user-facing lifecycle.
 * Use while writing and inspecting config; false leaves that provider's default untouched.
 *
 * @param agent - selected provider profile; an empty id is impossible after setup validation
 * @param spec - hook being registered; missing timeout metadata means the host default remains
 * @returns true when setup owns this timeout field, including approved Codex feedback and Stop hooks
 */
export function agentRegistersHostTimeout(
  agent: AgentProfile,
  spec: HookSpec,
): boolean {
  // Codex timeout ownership is limited to the live-proven PostToolUse and Stop registrations.
  if (agent.id === "codex") {
    return spec.id === "gruff-code-quality" || spec.id === "post-turn-safety";
  }
  return true;
}

/**
 * Complete handler shape one provider registers for a managed hook.
 *
 * Shell handlers carry a command and optional Windows override; Claude argv handlers carry ordered arguments, inert shell routes, and failure policy.
 * Compare the complete descriptor when reporting installation drift; reconstructing one command string loses provider-specific identity.
 */
export type AgentHookHandlerDescriptor =
  | { form: "shell"; command: string; commandWindows?: string }
  | {
      form: "argv";
      command: string;
      args: string[];
      bash: string;
      powershell: string;
      /** Claude Code 2.1.295+ refuses tools when this handler fails to start, times out, or exits outside 0/2; absent on feedback and Stop. */
      onFailure?: "block";
    };

/**
 * Describes the local process used when a user verifies an installed hook.
 *
 * Arguments retain the registered handler's platform contract; optional environment values preserve shell source on Windows.
 * Callers merge those values into the selected project's environment before spawning the replay.
 */
export interface AgentHookSpawnDescriptor {
  command: string;
  args: string[];
  env?: NodeJS.ProcessEnv;
  /** Provider hook directory relative to the selected project. */
  cwd?: string;
  windowsVerbatimArguments?: boolean;
}

/**
 * Quote one registration operand so PowerShell treats the user's paths as literal text.
 * Use while building the Windows command; an empty operand stays an empty argument.
 *
 * @param argumentValue - literal operand; empty means the registration passes an empty argument
 * @returns single-quoted PowerShell operand, including quotes for an empty value
 */
function quoteWindowsPowerShellArgument(argumentValue: string): string {
  return `'${argumentValue.replaceAll("'", "''")}'`;
}

/**
 * Build the Windows PowerShell command Codex and Copilot register, from source and literal operands.
 * The Base64 token keeps the generated bootstrap opaque to PowerShell; removing that token restores the argv indexes the bootstrap reads.
 *
 * @param bootstrapSource - Node startup code encoded as one operand; enabled hooks supply non-empty source
 * @param operands - ordered hook and project-discovery arguments; empty would leave the bootstrap without its required registration context
 * @returns PowerShell command that preserves the hook's exit status; never empty
 */
function windowsPowerShellHookCommand(
  bootstrapSource: string,
  operands: string[],
): string {
  const decoderSource =
    "eval(Buffer.from(process.argv.splice(1,1)[0],'base64').toString('utf8'))";
  const nodeCommand = [
    "node.exe",
    "-e",
    quoteWindowsPowerShellArgument(decoderSource),
    quoteWindowsPowerShellArgument(
      Buffer.from(bootstrapSource, "utf8").toString("base64"),
    ),
    ...operands.map(quoteWindowsPowerShellArgument),
  ].join(" ");
  // Literal location restoration preserves hostile-named roots that PowerShell's provider startup rejects as patterns.
  //
  // The null guard makes a missing Node executable fail instead of reusing PowerShell's empty native status as success.
  // Explicit exit propagation prevents Windows PowerShell from collapsing every non-zero native status to exit 1.
  return `Set-Location -LiteralPath ([Environment]::CurrentDirectory); $global:LASTEXITCODE = $null; & ${nodeCommand}; if ($null -eq $LASTEXITCODE) { exit 1 }; exit $LASTEXITCODE`;
}

export { agentHookSpawnDescriptor } from "../hook-spawn-descriptor.js";

/**
 * Build the handler descriptor written into the selected agent's configuration.
 *
 * Use during install, sync, and audit so every consumer derives one launch contract.
 * Claude uses the ADR-053 argv form. Codex and Copilot retain that deferred command for non-Windows hosts and add a PowerShell-safe Windows override.
 *
 * @param agentId - agent receiving the handler; empty is impossible after setup validation
 * @param hooksDirectory - project hook folder; empty would produce an invalid managed path
 * @param spec - hook behavior and script; missing metadata is rejected before config generation
 *
 * @returns complete provider handler descriptor; never empty because enabled hooks must be runnable
 * @throws when the selected provider has no hook config path
 */
export function buildAgentHookDescriptor(
  agentId: AgentId,
  hooksDirectory: string,
  spec: HookSpec,
): AgentHookHandlerDescriptor {
  const hookScriptPath = commandPath(hooksDirectory, spec.primaryScript);
  const hookLauncherPath = commandPath(hooksDirectory, "run-hook.mjs");
  const hookResponseMode = hookLaunchMode(agentId, spec);
  const registrationPath = PROFILES[agentId].hookConfigFile;
  // A provider without a config surface cannot receive the handler the user enabled.
  if (!registrationPath) throw new Error(`${agentId} has no hook config file`);
  // Codex can use managed ancestors but has no supported final host-root environment fallback.
  const rootEnvironmentName = agentId === "codex" ? "-" : "CLAUDE_PROJECT_DIR";
  // The shipped corpus needs four MiB by default; an explicit user budget takes precedence on every transport.
  const scanLimitDefaultsSource =
    spec.id === "post-turn-safety"
      ? "process.env.GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES??='4194304';"
      : "";
  // Claude's live capture approves exec form, while cross-loading shell hosts receive inert routes.
  if (agentId === "claude") {
    return {
      form: "argv",
      command: "node",
      args: [
        "-e",
        scanLimitDefaultsSource +
          structuredHookLaunchBootstrap(hookResponseMode),
        hookScriptPath,
        hookResponseMode,
        rootEnvironmentName,
        registrationPath,
        hookLauncherPath,
      ],
      bash: "exit 0",
      powershell: "exit 0",
      // A policy handler that never answers must not let the command through; Gruff stays a visible skip and Stop ignores the field.
      ...(hookResponseKind(spec) === "policy"
        ? { onFailure: "block" as const }
        : {}),
    };
  }
  // Antigravity starts from its agent directory, so its managed bootstrap path is relative to that directory.
  if (agentId === "antigravity") {
    return {
      form: "shell",
      command: [
        "node",
        `../${commandPath(hooksDirectory, "antigravity-hook-bootstrap.cjs")}`,
        hookScriptPath,
        hookResponseMode,
        rootEnvironmentName,
        registrationPath,
        hookLauncherPath,
      ].join(" "),
    };
  }
  const bootstrapSource =
    scanLimitDefaultsSource + hookLaunchBootstrap(hookResponseMode);
  const shellDescriptor: AgentHookHandlerDescriptor = {
    form: "shell",
    command: [
      "node",
      "-e",
      JSON.stringify(bootstrapSource),
      JSON.stringify(hookScriptPath),
      JSON.stringify(hookResponseMode),
      JSON.stringify(rootEnvironmentName),
      JSON.stringify(registrationPath),
      JSON.stringify(hookLauncherPath),
    ].join(" "),
  };
  // Codex and Copilot users on Windows need literal PowerShell transport; PowerShell cannot parse the JSON-quoted command.
  shellDescriptor.commandWindows = windowsPowerShellHookCommand(
    bootstrapSource,
    [
      hookScriptPath,
      hookResponseMode,
      rootEnvironmentName,
      registrationPath,
      hookLauncherPath,
    ],
  );
  return shellDescriptor;
}

/**
 * Build a handler descriptor after setup has selected an agent profile.
 * A profile without a hook folder is rejected so users never receive a dead config entry.
 *
 * @param agent - selected agent profile; a missing hook folder means this host cannot register hooks
 * @param spec - enabled hook; missing metadata is rejected before this writer runs
 * @returns complete provider handler descriptor; never empty for supported agents
 *
 * @throws when the selected agent has no managed hook directory
 */
export function managedAgentHookDescriptor(
  agent: AgentProfile,
  spec: HookSpec,
): AgentHookHandlerDescriptor {
  // An unsupported profile cannot offer a working hook, so setup fails before writing its config.
  if (!agent.hooksDir) throw new Error(`${agent.id} has no hooks dir`);
  return buildAgentHookDescriptor(agent.id, agent.hooksDir, spec);
}

/**
 * Build the single-string hook command for providers still on the deferred shell form.
 * Use only where a provider config field stores one command string.
 *
 * @param agentId - agent receiving the command; empty is impossible after setup validation
 * @param hooksDirectory - project hook folder; empty would produce an invalid managed path
 * @param spec - hook behavior and script; missing metadata is rejected before config generation
 *
 * @returns shell-neutral Node command; never empty for shell-form providers
 * @throws when the provider uses a structured argv descriptor instead of one command string
 */
export function buildAgentHookCommand(
  agentId: AgentId,
  hooksDirectory: string,
  spec: HookSpec,
): string {
  const descriptor = buildAgentHookDescriptor(agentId, hooksDirectory, spec);
  // An argv handler has no faithful single-string form; callers must read the descriptor.
  if (descriptor.form !== "shell") {
    throw new Error(
      `${agentId} registers a structured argv handler; read buildAgentHookDescriptor`,
    );
  }
  return descriptor.command;
}

/**
 * Build the single-string managed command for a shell-form provider profile.
 * A profile without a hook folder is rejected so users never receive a dead config entry.
 *
 * @param agent - selected agent profile; a missing hook folder means this host cannot register hooks
 * @param spec - enabled hook; missing metadata is rejected before this writer runs
 * @returns registered Node command; never empty for shell-form providers
 *
 * @throws when the agent has no hook directory or registers a structured argv handler
 */
export function managedAgentHookCommand(
  agent: AgentProfile,
  spec: HookSpec,
): string {
  // An unsupported profile cannot offer a working hook, so setup fails before writing its config.
  if (!agent.hooksDir) throw new Error(`${agent.id} has no hooks dir`);
  return buildAgentHookCommand(agent.id, agent.hooksDir, spec);
}

/**
 * Identify an exact managed script token without claiming similar user hook names.
 *
 * Use before setup adds, replaces, or removes a registration.
 * For example, `custom-post-turn-safety.sh` remains user-owned.
 *
 * @param commands - runnable fields joined by newlines; empty means this entry runs nothing and cannot be managed
 * @param script - managed script filename to look for, such as `post-turn-safety.sh`
 * @returns true for a managed script launch; false preserves the entry as the user's own hook
 */
function commandsReferenceScriptToken(
  commands: string,
  script: string,
): boolean {
  const escapedScript = script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The name must start at a path or word boundary and end at one, so `custom-<name>` never matches.
  const scriptTokenPattern = new RegExp(
    `(?:^|[\\s"'\`=/\\\\])${escapedScript}(?=$|[\\s"'\`;|&),])`,
    "mu",
  );
  return scriptTokenPattern.test(commands);
}

/**
 * Flatten every runnable text field one config entry exposes for token scanning.
 * Use so string commands and structured argv operands share one recognition path.
 *
 * @param entry - keyed config row; missing command, shell, and args fields yield empty text
 * @returns newline-joined command strings and string argv elements; empty means nothing runnable
 */
function entryCommandSearchText(entry: AgentHookJsonObject): string {
  // Structured handlers carry their operands as argv elements rather than one shell string.
  const argumentOperands = Array.isArray(entry.args)
    ? entry.args.filter(
        (argumentValue): argumentValue is string =>
          typeof argumentValue === "string",
      )
    : [];
  return [
    typeof entry.command === "string" ? entry.command : "",
    typeof entry.commandWindows === "string" ? entry.commandWindows : "",
    typeof entry.bash === "string" ? entry.bash : "",
    typeof entry.powershell === "string" ? entry.powershell : "",
    ...argumentOperands,
  ].join("\n");
}

/**
 * Check command fields and argument lists, including commands inside nested matcher groups.
 * Only a runnable field can establish that a provider still uses a retired script.
 *
 * @param entry - an event row from the provider's hook configuration
 * @param script - script filename whose registration the caller needs to distinguish from its replacement
 * @returns true when a runnable field names this script
 */
export function entryReferencesScript(entry: unknown, script: string): boolean {
  if (!isAgentHookJsonObject(entry)) return false;
  if (commandsReferenceScriptToken(entryCommandSearchText(entry), script))
    return true;
  return (
    Array.isArray(entry.hooks) &&
    entry.hooks.some((hook) => entryReferencesScript(hook, script))
  );
}

/**
 * Detect a direct command that launches one current or retired managed script.
 * Use before setup claims ownership of a user's config row.
 *
 * @param entry - unknown parsed row; null, empty, or primitive values cannot launch a hook
 * @param spec - managed hook contract; empty script metadata matches no command
 * @returns true for an exact managed script token; false preserves user-authored commands
 */
export function commandEntryReferencesSpec(
  entry: unknown,
  spec: HookSpec,
): boolean {
  // Non-object JSON cannot represent a runnable hook command.
  if (!isAgentHookJsonObject(entry)) return false;
  const commands = entryCommandSearchText(entry);
  // Shared runtime files are dependencies, never ownership of a sibling registration.
  if (commandsReferenceScriptToken(commands, spec.primaryScript)) return true;
  // A pre-cutover registration remains owned while its Node replacement is installed.
  if (
    spec.primaryScript.endsWith(".mjs") &&
    commandsReferenceScriptToken(
      commands,
      spec.primaryScript.replace(/\.mjs$/u, ".sh"),
    )
  )
    return true;
  // Historical deny script names remain managed so upgrades can remove them.
  if (
    spec.id === "deny-dangerous" &&
    LEGACY_DENY_DANGEROUS_SCRIPT_NAMES.some((script) =>
      commandsReferenceScriptToken(commands, script),
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Detect one managed command inside a direct row or nested matcher group.
 * Use for safe replacement, removal, and registration diagnostics.
 *
 * @param entry - unknown parsed row; null or empty values contain no managed command
 * @param spec - managed hook contract; empty script metadata cannot match
 * @returns true when any nested command is setup-owned; false keeps user rows untouched
 */
export function entryReferencesSpec(entry: unknown, spec: HookSpec): boolean {
  // Non-object JSON cannot contain a managed hook command or nested hook list.
  if (!isAgentHookJsonObject(entry)) return false;
  // A direct command match is enough for upgrade removal and replacement.
  if (commandEntryReferencesSpec(entry, spec)) return true;
  // Matcher groups nest the runnable command under their hooks array.
  if (Array.isArray(entry.hooks)) {
    return entry.hooks.some((hook) => entryReferencesSpec(hook, spec));
  }
  return false;
}

/**
 * Compare one config row with a complete provider handler descriptor.
 * Use for exact installed-state and drift decisions; partial argv matches stay stale.
 *
 * @param entry - keyed config row; missing handler fields cannot equal a descriptor
 * @param agentId - selected provider; Copilot compares both of its shell fields
 * @param descriptor - expected complete handler; never empty for supported providers
 *
 * @returns true only when every selected descriptor field is byte-identical
 */
export function entryCarriesHandlerDescriptor(
  entry: AgentHookJsonObject,
  agentId: AgentId,
  descriptor: AgentHookHandlerDescriptor,
): boolean {
  // Copilot stores the JSON-quoted command for Bash and the literal PowerShell override for Windows.
  if (agentId === "copilot") {
    return (
      descriptor.form === "shell" &&
      entry.bash === descriptor.command &&
      entry.powershell === descriptor.commandWindows
    );
  }
  // Argv handlers must match the executable, every ordered argument, both inert shell routes, and the failure policy exactly.
  if (descriptor.form === "argv") {
    // Missing argv cannot reproduce the structured handler the user enabled.
    if (!Array.isArray(entry.args)) return false;
    const registeredIdentityFields = [
      entry.command,
      entry.bash,
      entry.powershell,
      entry.onFailure,
    ];
    const expectedIdentityFields = [
      descriptor.command,
      descriptor.bash,
      descriptor.powershell,
      descriptor.onFailure,
    ];
    // A changed executable, shell route, or failure policy is registration drift even when the argument list still matches.
    if (
      !registeredIdentityFields.every(
        (fieldValue, fieldIndex) =>
          fieldValue === expectedIdentityFields[fieldIndex],
      )
    ) {
      return false;
    }
    const registeredArguments = entry.args;
    return (
      registeredArguments.length === descriptor.args.length &&
      descriptor.args.every(
        (argumentValue, argumentIndex) =>
          registeredArguments[argumentIndex] === argumentValue,
      )
    );
  }
  // Shell handlers must retain the exact managed command before their optional Windows override is compared.
  if (entry.command !== descriptor.command) return false;
  return (
    descriptor.commandWindows === undefined ||
    entry.commandWindows === descriptor.commandWindows
  );
}

/**
 * Check one managed row against the current launcher and response contract.
 * Use so status can distinguish stale commands from other registration drift.
 *
 * @param entry - unknown parsed row; null or empty values cannot match a command
 * @param agent - selected provider; a null hook directory makes expected-descriptor creation throw
 * @param spec - expected hook contract; empty metadata cannot produce an exact descriptor
 *
 * @returns true for byte-identical direct or nested handlers; false means command repair is needed
 */
export function entryMatchesSpecCommand(
  entry: unknown,
  agent: AgentProfile,
  spec: HookSpec,
): boolean {
  // Non-object JSON cannot represent a valid managed registration.
  if (!isAgentHookJsonObject(entry)) return false;
  // A direct handler must equal the registry-generated descriptor field for field.
  if (commandEntryReferencesSpec(entry, spec)) {
    const expectedDescriptor = managedAgentHookDescriptor(agent, spec);
    return entryCarriesHandlerDescriptor(entry, agent.id, expectedDescriptor);
  }
  // Matcher groups can carry the exact managed handler one level below the event row.
  if (Array.isArray(entry.hooks)) {
    return entry.hooks.some((hook) =>
      entryMatchesSpecCommand(hook, agent, spec),
    );
  }
  return false;
}

/**
 * Check the provider timeout separately from managed command bytes.
 * Use so users receive precise timeout-drift repair guidance.
 *
 * @param entry - unknown parsed row; null or empty values cannot carry a timeout
 * @param agent - selected provider profile
 * @param spec - expected hook; an absent timeout keeps an unowned provider default valid
 *
 * @returns true when timeout is exact or unowned; false means the host may end the hook too early
 */
export function entryMatchesSpecTimeout(
  entry: unknown,
  agent: AgentProfile,
  spec: HookSpec,
): boolean {
  // Non-object JSON cannot carry a valid host timeout.
  if (!isAgentHookJsonObject(entry)) return false;
  // A direct managed command owns the timeout field at the same object level.
  if (commandEntryReferencesSpec(entry, spec)) {
    // Unowned or absent timeout metadata leaves the provider's current default valid.
    if (
      !agentRegistersHostTimeout(agent, spec) ||
      spec.timeoutSec === undefined
    )
      return true;
    const timeoutField = agent.id === "copilot" ? "timeoutSec" : "timeout";
    return entry[timeoutField] === spec.timeoutSec;
  }
  // Matcher groups carry timeout beside the nested runnable command.
  if (Array.isArray(entry.hooks)) {
    return entry.hooks.some((hook) =>
      entryMatchesSpecTimeout(hook, agent, spec),
    );
  }
  return false;
}

/**
 * Check command and timeout together for the installed state shown to users.
 * Use as the exact-registration decision after event and matcher selection.
 *
 * @param entry - unknown parsed row; null or empty values cannot be installed
 * @param agent - selected provider profile
 * @param spec - expected managed hook contract
 *
 * @returns true only when command and timeout are current; false exposes repairable drift
 */
export function entryMatchesSpecRegistration(
  entry: unknown,
  agent: AgentProfile,
  spec: HookSpec,
): boolean {
  // Both links must match; a stale response mode or timeout keeps the registration non-current.
  if (!entryMatchesSpecCommand(entry, agent, spec)) return false;
  return entryMatchesSpecTimeout(entry, agent, spec);
}

/**
 * Translate registry matchers into the exact tool names one provider emits.
 * Use when setup writes and later verifies a tool-triggered registration.
 *
 * @param agent - selected provider profile
 * @param spec - managed hook; an empty matcher yields no tool-triggered coverage
 * @returns provider matcher; empty only for matcherless Stop events
 */
export function matcherForAgent(agent: AgentProfile, spec: HookSpec): string {
  // Stop events are matcherless because they follow the completed user turn rather than a tool.
  if (spec.event === "Stop") return "";
  // Overrides come first, so Claude's native PowerShell reaches the explicit unsupported-tool denial instead of bypassing both policies.
  const matcherOverride = toolMatcherOverride(agent.id, spec.id);
  if (matcherOverride !== null) return matcherOverride;
  // Codex reports source edits through the canonical apply_patch tool observed in live delivery.

  if (agent.id === "codex" && spec.id === "gruff-code-quality") {
    return "^apply_patch$";
  }
  // Other providers retain the registry matcher after their explicit tool mappings above.
  if (agent.id !== "antigravity") return spec.matcher;
  // Antigravity uses its file-edit tool names for the same user action.
  if (spec.id === "gruff-code-quality") {
    return [
      "edit_file",
      "write_file",
      "write_to_file",
      "replace_file_content",
      "multi_replace_file_content",
    ].join("|");
  }
  // Git mutation protection follows Antigravity's shell tool, where the user's Git command is executed.
  if (spec.id === "deny-git-mutations") return "run_command";
  // Antigravity policy coverage includes both shell and direct file actions users can request.
  // The CLI names its file tools read_file, write_file and edit_file; the IDE uses the longer names.
  if (spec.id === "deny-dangerous") {
    return [
      "run_command",
      "view_file",
      "read_file",
      "write_file",
      "edit_file",
      "grep_search",
      "write_to_file",
      "replace_file_content",
      "multi_replace_file_content",
    ].join("|");
  }
  return spec.matcher;
}

/**
 * Select provider tool names that replace the registry matcher for policy checks and Codex timing advice.
 * Use before general matcher translation; null means this hook/provider pair has no override.
 *
 * @param agentId - provider whose tool names appear in the registration
 * @param hookId - enabled hook; an unmatched id leaves its registry matcher in use
 * @returns provider tool matcher, or null to continue with the registry's normal matcher
 */
function toolMatcherOverride(agentId: AgentId, hookId: string): string | null {
  // Match the individual GitHub tool name when Codex delivers it, including calls from code mode.
  if (agentId === "codex" && hookId === "deny-git-mutations")
    return "^Bash$|^mcp__codex_apps__github_.*$";
  // Codex timing advice uses the shell and apply_patch tool names Codex reports, in place of the registry's Claude tool names.
  if (agentId === "codex" && hookId === "milestone-timing")
    return "Bash|^apply_patch$";
  // Claude policy checks cover its shell and monitor tools before those actions can affect the user's project.
  if (
    agentId === "claude" &&
    ["deny-dangerous", "deny-git-mutations"].includes(hookId)
  )
    return "Bash|PowerShell|Monitor";
  // Copilot content protection also checks direct file tools the user's agent may invoke.
  if (agentId === "copilot" && hookId === "deny-dangerous")
    return "bash|powershell|view|edit|create|grep|rg|str_replace_editor";
  return null;
}
