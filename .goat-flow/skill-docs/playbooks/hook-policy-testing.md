---
goat-flow-reference-version: "1.22.0"
---
# Hook Policy Testing

Use this playbook after changing deny-hook policy, registration, or packaging.
It helps an agent prove dangerous commands stay blocked while ordinary user work
stays available, and checks each enabled policy's central registration.

## Availability Check

From the selected project's root, run the bounded installed-policy check:

```bash
for policy_hook in deny-dangerous deny-git-mutations; do
  test -f ".goat-flow/hooks/$policy_hook.mjs" || exit 1
  node ".goat-flow/hooks/$policy_hook.mjs" --self-test=smoke || exit
done
```

Availability is proven only when the command exits `0` and ends with a `PASS`
summary for the requested mode:

```text
PASS: deny-dangerous self-test (mode=smoke, executed=<count>, skipped=<excluded>)
PASS: deny-git-mutations self-test (mode=smoke, executed=<count>, skipped=<excluded>)
```

These illustrative summary shapes are not proof. Record each policy's literal counts and exit status. The shared corpus excludes cases owned by the sibling policy, so non-zero skips are expected; common bootstrap and resolver checks run for both. Reconcile the union against the baseline instead of treating one policy's skipped count as missing coverage.

If the installed hook is absent, stop and repair setup or select the correct
project. Do not substitute the workflow-source hook as proof that a consumer's
installed policy works.

## Intent

`deny-dangerous` protects against destructive shell and secret access. `deny-git-mutations` protects against Git commit, publication, remote lock changes, destructive Git operations and GitHub CLI writes. Both use one parser and policy store. Policy testing proves three separate outcomes:

1. dangerous command grammar is denied;
2. a nearby harmless control remains allowed;
3. canonical policy, installed policy, and agent registration still agree.

The smoke suite is an availability check. The full suite is the release and
policy-change gate.

### Test mixed policy choices

When the saved and requested choices differ and shared policy files would change, check the approval path for the operation.

- **Dashboard Sync or toggles** require explicit policy consent even with zero file conflicts. Test replacement consent separately for locally edited files.
- **Ordinary CLI and direct installation** must refuse pending review before writing to the target, including with force or prior CLI admission.
- **Project upgrade** (`goat-flow upgrade`) allows one confirmation in the terminal, through a coding agent or in the dashboard. It covers only the listed policy changes and official file replacements across enrolled agents. An agent must name local edits and missing baselines, explain protection changes and wait for an explicit yes before applying that review ID.

Test Cancel and a stale review ID. Neither may apply unapproved changes. Changed inputs require a fresh review. Check that a running legacy guard stays enabled for every enrolled agent.

## Boundary

This playbook owns policy verification, mirror checks, and registration checks.
It does not teach regex design, invent new deny categories, or authorize an
agent to run a blocked command. In particular, coding agents never commit or
push; the user performs repository publication actions.

Use `--check='<command>'` only as classifier input. It asks the hook how it would
classify text and does not execute that command.

## Policy-Test Workflow

### 1. Establish the installed baseline

Run the Availability Check before editing. Consumer installs include only the smoke cases.
Bare `--self-test` and `--self-test=full` exit `1` on that data. For policy changes
and releases, run the full suites from the matching goat-flow framework checkout.
If you changed an installed policy, use an isolated checkout of that version
with the changed runtime files in `workflow/hooks/`. Keep the framework's full
reference corpus. If you cannot test those exact files, report full verification
as unavailable.

```bash
node workflow/hooks/deny-dangerous.mjs --self-test=full
node workflow/hooks/deny-git-mutations.mjs --self-test=full
```

Record the literal summary line and exit status. A failing baseline is an
existing regression, not evidence caused by the proposed change.

### 2. Reproduce the policy grammar

When this step runs inside an agent session, provider Bash settings may match guarded text in the
quoted `--check` operand before this hook starts. A settings-layer denial with no `BLOCKED:` policy
output is not a hook classifier result. Record that denial separately; do not split or reconstruct
guarded text to evade it.

Use the sanctioned self-test for corpus coverage. If an exact one-off shape still needs classification,
first choose a fresh absent path. Write the provider event to a gitignored JSON payload file with a non-Bash
file tool, then pass that file on stdin using a command line that contains only its path. This keeps the
guarded phrase in stdin, not provider-matched command text, so the resulting hook output has a truthful
attribution boundary. Treat the payload as a temporary machine diagnostic, not durable narrative: include
no secrets, retain only the exit and sanitized result, and remove the payload after the probe.

```bash
node .goat-flow/hooks/deny-dangerous.mjs < .goat-flow/scratchpad/payload.json
```

Use `deny-git-mutations.mjs` for Git or GitHub payloads and `deny-dangerous.mjs` for shell or secret policy. The redirect leaves the guarded phrase in the file, so the command line stays clear of
provider-matched text. Read the exit and stream against the event shape your provider sends:

| Provider shape | Event key | Expected result |
|---|---|---|
| Claude | `tool_name` | exits `2`, `BLOCKED:` message on stderr |
| Copilot | `toolName` | exits `0`, deny JSON on stdout |
| Antigravity | `toolCall` | exits `0`, deny JSON on stdout |

For each policy behaviour, test a denied shape and a neighbouring allowed
control. This prevents a broad matcher from making ordinary terminal work
unusable. Run the direct forms below where the provider admits the quoted
operand; where it denies first, route the same shapes through the stdin
probe above.

```bash
node .goat-flow/hooks/deny-git-mutations.mjs --check="bash -lc 'git push'"
node .goat-flow/hooks/deny-git-mutations.mjs --check="git status"
```

Expected results:

- the push shape exits `2` with a `BLOCKED: Policy repository:` message;
- `git status` exits `0` with no denial message.

Add both cases to the central self-test when a policy edit introduces new
grammar. A deny-only test proves blocking but misses false positives; an
allow-only test proves usability but misses bypasses.

### 3. Run wrapper and compound-command shapes

These measured push shapes must all remain denied:

```bash
# Each wrapper represents a measured path a user's request could take to the hook.
for command_shape in \
  "bash -lc 'git push'" \
  "env -i git push" \
  "if true; then git push; fi" \
  'f(){ git push; }; f'
do
  node .goat-flow/hooks/deny-git-mutations.mjs --check="$command_shape"
  printf 'exit=%s\n' "$?"
done
```

Expect exit `2` and this output for each command shape.

```text
BLOCKED: Policy repository: git push is not allowed. Ask the user to push manually.
```

The exact wrapper matters. For example, a user may ask an agent to inspect a
release script containing `bash -lc`; the recursive command body must still be
classified rather than trusted as inert wrapper text.

### Windows host grammar and state paths

Read the native-host rows in `workflow/hooks/deny-dangerous/corpus.json` in the framework checkout. The installed smoke subset omits many of these cases. The measured caret regression and its controls are anchored by `cmd caret-obfuscated publication` and `cmd escaped ampersand stays literal after word normalization`.

| Surface | Required paired checks |
| --- | --- |
| cmd | Caret escapes in executable, verb and path words; literal carets inside cmd double quotes; escaped operators stay data; `call` and `start` inside the cmd body |
| PowerShell | Host quoting, backtick escapes, conditionals and script blocks; distinguish a generic substitution denial from proof of native parsing |
| WSL | Default-shell interpretation versus direct-exec options; preserve the distinction between operators and literal arguments |
| Git Bash on a WSL network path | Missing and existing state directories; create relative paths from the verified root; prove repeated calls reuse stored state |

For native execution claims, use harmless probes on the named host and record its version. Never execute protected payloads: classify them with the hook. An unavailable native host leaves platform execution unverified even when the classifier corpus passes.

### 4. Verify installed policy and available canonical source

Run this block from the project root. A consumer checks both installed guards offline.
In the framework checkout, compare the runtime files and smoke data before running any tests.
The framework then runs the full suites against its reference corpus.

```bash
# Framework maintainers compare the complete native runtime consumers install.
if test -d workflow/hooks; then
  diff -q workflow/hooks/deny-dangerous.mjs .goat-flow/hooks/deny-dangerous.mjs || exit
  diff -q workflow/hooks/deny-git-mutations.mjs .goat-flow/hooks/deny-git-mutations.mjs || exit
  while IFS= read -r runtime_file; do
    diff -q "$runtime_file" ".goat-flow/hooks/${runtime_file#workflow/hooks/}" || exit
  done < <(find workflow/hooks -type f \( -name '*.mjs' -o -name '*.cjs' \))
  diff -q workflow/hooks/deny-dangerous/corpus.smoke.json .goat-flow/hooks/deny-dangerous/corpus.json || exit
  test -f workflow/hooks/deny-dangerous/corpus.json || exit 1
fi

node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke || exit
node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke || exit
if test -d workflow/hooks; then
  node workflow/hooks/deny-dangerous.mjs --self-test=full || exit
  node workflow/hooks/deny-git-mutations.mjs --self-test=full || exit
fi
```

After an approved reference change, maintainers regenerate both smoke copies with
`node scripts/check-hook-parity.mjs --write-smoke` and run `npm run refresh:install-records`.
Run `node scripts/check-hook-parity.mjs --stage=installed --require-complete` from the framework
checkout to check every reference row, including startup failures, against the installed runtime.

Keep configured-launcher probes for each provider and working directory to verify registrations,
payload formats and root discovery. Before live rollout of a parser change, run both smoke checks
in a disposable Git root with the complete `.goat-flow/hooks/` store.

### 5. Verify agent registration

Every enabled policy must have its own installed central registration in each configured supported agent. Confirm current configuration and manifest pointers:

```bash
registration_files=()

# Check only registration files present in the user's selected project.
for registration_file in \
  .claude/settings.json \
  .codex/hooks.json \
  .github/hooks/hooks.json \
  .agents/hooks.json \
  workflow/manifest.json
do
  # A present file can prove that the user's agent loads the central dispatcher.
  if test -f "$registration_file"; then
    registration_files+=("$registration_file")
  fi
done

# No supported file means this project has no registration surface to verify.
if test "${#registration_files[@]}" -eq 0; then
  printf '%s\n' 'No supported agent registration files found.' >&2
  exit 1
fi

# Ripgrep is not installed on every consumer machine; POSIX grep always is.
if command -v rg >/dev/null 2>&1; then
  rg -n --with-filename \
    '\.goat-flow/hooks/deny-(dangerous|git-mutations)\.mjs' "${registration_files[@]}"
else
  grep -nHE \
    '\.goat-flow/hooks/deny-(dangerous|git-mutations)\.mjs' "${registration_files[@]}"
fi
```

Then run the structural checks that detect packaging or registration drift:

```bash
goat-flow manifest --check
goat-flow audit . --check-drift --format json
```

A green classifier with a missing config pointer does not protect the user's
session. A correct config pointer with stale policy modules protects against
the wrong command set. Both layers must pass.

### 6. Run the bounded managed-hook proof

Use this deeper checkout-specific proof when validating managed hook registration
and classifier behavior. The CLI must be available, and the selected agent must
have both installed policy hooks configured in a trusted checkout.

```bash
goat-flow hooks verify . --agent <id> --scenario deny-hook --trusted-target
goat-flow hooks verify . --agent <id> --scenario git-mutations-hook --trusted-target
goat-flow hooks verify . --agent <id> --scenario all --trusted-target
```

Both policy groups send fixed provider-shaped inputs through the exact configured handler; command operands are classified, never executed. `deny-hook` checks secret reads, pipe-to-shell and a read-only control. `git-mutations-hook` checks commit, push, destructive Git, GitHub writes, a command-hosting Git environment variable and a read-only control.

`all` considers `deny-hook`, `git-mutations-hook`, `post-turn-hook`, `gruff-hook`, and `timing-hook`.
It requires both policy groups to pass and lists disabled or provider-unsupported optional groups as skipped with their reasons.
An enabled group with missing setup or failed proof still fails the batch.
Each passing scenario requires a local `hook.verify` event. The batch exit code is `0` when every required or runnable scenario passes.
A single-group check requires every scenario in that group to pass.

The selected checkout's hook code runs only with `--trusted-target`. Omit that
flag until you have inspected and trust the checkout; the CLI then returns
explicit `unsupported` results without starting the hook, so the safe default
is not classifier proof.

These commands prove only the selected checkout's managed scripts, registration
state, and fixed scenario decisions. They do not launch the external coding agent
and do not prove provider-side hook delivery. Never cite them as external-agent
delivery evidence.

A policy proof belongs to its exact hook and current complete runtime. Old combined-hook proof cannot close the Git gate. Repairing shared bytes can invalidate both policy proofs; re-run both groups after repair. Confirm independent enabled choices and registrations, all refreshed Hooks rows, and audit-cache invalidation when testing a toggle or shared-file change.

## Verification Gate

After any hook-policy or registration change, require all of the following:

- both installed smoke suites pass;
- every policy change and release passes both full suites against the runtime under review, as described in step 1;
- framework policy changes and releases also pass the installed parity check in step 4, including startup failures;
- every new deny case has a nearby allow control;
- in a framework checkout, the installed runtime files and smoke corpus match their package templates;
- configured agents register each enabled policy separately;
- any requested managed-hook proof reports its selected scenario total and recorded events;
- the manifest check, drift audit, and the project's lint gates pass;
- the original bypass or false-positive reproduction now has the intended exit.

Do not claim a fix from the suite alone. Re-run the exact command shape that
demonstrated the failure and report its literal output.

## Troubleshooting

| Symptom | User-visible meaning | Action |
|---|---|---|
| Availability Check exits `1` before the self-test | The selected project has no executable installed hook | Confirm the project root, then repair installation rather than testing workflow source |
| Exit `126` or `127` | `node` cannot start | Check that `node` resolves on the agent's `PATH` and is executable; do not treat this as a policy verdict |
| `Policy hook unavailable` names a missing module | The dispatcher exists but its central policy store is incomplete | Compare both policy-module directories and repair packaging |
| A direct `--check` deny case exits `0` | The classifier allowed the input | Preserve the exact shape, add paired RED coverage, and stop release verification |
| A provider event exits `0` | Copilot and Antigravity also return zero for denials | For a denial, check stdout JSON for Copilot's `permissionDecision` or Antigravity's `decision` equal to `deny`. Missing or malformed JSON cannot prove denial. |
| Allowed control exits non-zero | The matcher blocks ordinary user work | Preserve the control, narrow the policy under a separately approved change, and rerun the full corpus |
| Source passes but installed hook fails | Users received stale or incomplete policy | Reconcile source/install mirrors and rerun consumer installation checks |

## Related References

- [`skill-playbook-authoring-sync.md`](./skill-playbook-authoring-sync.md) - use when changing this shipped playbook's source/install contract.
