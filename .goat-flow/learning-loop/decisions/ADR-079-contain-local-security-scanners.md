# ADR-079: Run local security scanners only inside a sandbox that goat-flow controls

**Status:** Accepted
**Date:** 2026-12-15
**Updated:** 2026-12-16

## Context

goat-security can read code and weigh evidence, but until now it had no scanner route that an installed project could use. Adding one means goat-flow starts a third-party program over a project that may be hostile.

Semgrep is the first scanner. Reading its 1.189.0 source showed why a plain child process is not enough:

- A default scan starts Git inside the project, and a repository's own Git configuration can name a program for Git to run.
- A source comment can hide a result, and a project ignore file can hide whole folders.
- `semgrep --version` can contact semgrep.dev.
- The JSON result repeats matched source text, so printing it could expose a credential to a chat or a log.

ADR-032 trusts analyzers installed in the project for Gruff edit hooks. That trust does not fit an assessment whose subject is the project itself.

On 2026-12-15 the owner accepted this contract: scans on Linux and WSL2 only, rules that stay in the npm package, and one trial with real Semgrep.

## Decision

A scanner runs only through `goat-flow security run`, and only when every one of these conditions holds:

- **Approval.** A person approves one preview. The run rebuilds that preview and refuses when its digest differs. The digest shows that nothing changed. It cannot show who approved, so goat-security still has to ask.
- **Program.** The scanner lives outside the project, where only the current user or root can replace it. `uv` and `pipx` installations qualify because their folders record the version without starting anything.
- **Containment.** `bwrap` gives the scan a private read-only copy of the selected files, with no network, credentials, home folder or other processes. A missing control withholds the run, and no flag overrides that.
- **Workspace.** Preview names `goat-flow/security` under an absolute `XDG_CACHE_HOME` or `~/.cache`. Run checks the path again before and after creating it. The folder belongs to the user, has mode 0700 and sits outside the project. A missing name requires a parent that other users cannot write to.
- **Concurrency.** Each private folder admits one scan. The CLI opens `scan.lock` and passes the descriptor to `/usr/bin/flock`. The CLI keeps the lock until it removes the copy. The kernel releases it if the CLI dies. The file stays in place so every scan locks the same file.
- **Rules.** Rules come from the running npm package and must match a packaged digest. The scanned project's own rule and ignore files are never used. When that package sits inside the scanned project, the result is `UNVERIFIED`, because the project could have changed the rules and their digest.
- **Output.** Scanner text stays in memory under a byte limit. Only checked rule names, paths, line numbers, severities and counts leave the process.

A scanner result is a lead. It becomes a finding only when a reviewer supplies the goat-security finding fields, and no result clears code. People on other platforms, or with their own rules, can import a Semgrep or Gitleaks JSON report, which stays `UNVERIFIED`.

goat-flow never installs a scanner and needs no account. A later scanner must meet the same contract or use import only. The code owns the limits and argument list (`src/cli/security/contract.ts`, search: `SCAN_LIMITS`; `src/cli/security/semgrep-adapter.ts`, search: `semgrepArguments`).

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| Let the agent run Semgrep directly | The agent sees matched source, the project can influence the scan and network use depends on flags | Rejected |
| Start Semgrep with safe flags and no sandbox | Simplest, and works on macOS and Windows, but one wrong or changed flag loses the protection and leftover workers can survive | Rejected |
| Run Semgrep in Docker | Works on more hosts, but needs a root-equivalent socket and an image download | Rejected |
| Copy the rules into each project | Teams could edit them, but so could the project under assessment | Rejected; import covers custom rules |
| Import reports only | Needs no containment, but goat-flow could never say which files or rules produced the evidence | Kept as the fallback |
| `bwrap` on Linux and WSL2 | macOS, Windows and hosts that block user namespaces cannot run a scan | Accepted |
| A per-user abstract socket or a predictable name under a shared temporary folder | Another account can reserve the name first | Rejected |
| A PID or socket file that callers remove after a crash | Two callers can race to replace the stale file | Rejected |
| A lock held by a helper throughout the scan | The helper can exit before cleanup finishes. A shared descriptor avoids that dependency | Rejected |

## Consequences

- Three original MIT rules cover command injection in TypeScript, Python and PHP. They prove the route and are not broad coverage.
- A folder with the sticky bit, such as `/tmp`, counts as safe because other users cannot replace entries they do not own.
- The preview hashes the scanner's entry script, its core program and the Python interpreter. The scanner's other Python files are trusted by location only, and the preview says so.
- Memory and process limits are sampled four times a second, so a short overshoot is possible.
- Semgrep stops at startup when it finds no certificate list, even offline. The sandbox points it to the list inside its own installation.
- A crash can leave a private source copy behind. The next run reports it and does not delete it.
- Gitleaks, the second scanner, meets the same contract with one difference: its rules are built into the program, so the program's digest in the preview stands for the rules. A history scan also starts the root-owned `/usr/bin/git` inside the sandbox. Git reads a new bare copy that holds only objects, refs and goat-flow's own configuration and attributes, so nothing from the project can name a program for it to start. The helpers Git keeps in `/usr` are trusted by location only, and `git log -p` starts none of them with that configuration. Files and history scans are approved separately (`src/cli/security/git-history.ts`, search: `COPY_ATTRIBUTES`).
- [ADR-080](ADR-080-choose-local-security-scanners.md) explains which scanners goat-flow supports and which checks projects manage in CI.

## Reversibility

Two-way. Removing the `security` command and its playbook route returns goat-security to reading code. Saved reports are plain Markdown and stay readable.

Revisit this decision when macOS or Windows offers a supported equivalent for every control, or when a scanner that must reach the network is proposed.
