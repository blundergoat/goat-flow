#!/usr/bin/env bash
# shellcheck disable=SC2317
# The EXIT trap calls report helpers that shellcheck cannot trace, so its unreachable-code warning is disabled here.

# Run bash scripts/preflight-checks.sh before accepting a change or preparing a release.
#
# - Review the phased report for shell and source checks, tests, policy, documentation drift and broken links.
# - Use --verbose to expand every section. Interactive runs also show elapsed time during long checks.
# - Redirect the report to save it without progress messages. Any failing check returns a nonzero status to the shell or CI job.
#
# Requires Bash, Node, npm and Git. Use --help for options and timeouts.

set -euo pipefail

ROOT_DIR="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT_DIR" || exit 1
MANIFEST_PATH="$ROOT_DIR/workflow/manifest.json"

# Read display preferences before choosing terminal colours, symbols and line widths.
verbose=0
no_color=
ascii_mode=
skip_tests=0
# Read display options before choosing the report format the developer will see.
for arg in "$@"; do
    case "$arg" in
        -v|--verbose) verbose=1 ;;
        --no-color)   no_color=1 ;;
        --ascii)      ascii_mode=1 ;;
        --skip-tests) skip_tests=1 ;;
        -h|--help)
            cat <<'HELP'
Usage: preflight-checks.sh [--verbose] [--no-color] [--ascii] [--skip-tests] [--help]

Runs the local pre-flight quality gate. Exits 0 when all checks pass,
non-zero otherwise.

Interactive Tests and Dependency Audit runs show one elapsed-time heartbeat
every 10 seconds. Redirected and CI output remains deterministic and contains
no heartbeat lines.

Options:
  -v, --verbose    Expand every sub-check (default collapses to one row per
                   section; failing/warning sections always expand).
      --no-color   Disable ANSI colour. Equivalent to NO_COLOR=1.
      --ascii      Force ASCII fallback for terminals without box-drawing.
                   Auto-enabled when LANG/LC_ALL is missing UTF-8.
      --skip-tests Report the package test command as skipped instead of
                   running it; for callers that run the suite separately.
  -h, --help       Show this help and exit.

Environment:
  NO_COLOR=1     - same as --no-color
  FORCE_COLOR=1  - force colour even when stdout is not a TTY
  COLUMNS=N      - override terminal width detection (default: tput cols, or 80)
  CI=true        - implies --no-color unless FORCE_COLOR is set
  GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS=N
                 - test command timeout in seconds (default: 600; 0 disables)
  GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS=N
                 - dependency audit timeout in seconds (default: 120; 0 disables)
HELP
            exit 0
            ;;
        *)
            echo "preflight-checks.sh: unknown option: $arg" >&2
            echo "Run with --help for usage." >&2
            exit 2
            ;;
    esac
done

# Read the manifest's lists of skills, references and agent instructions so preflight checks what this version actually ships.
manifest_eval() {
    local key="$*" index
    # A worker can reuse the parent's manifest results without starting Node for each check.
    if [[ "${manifest_cache_ready:-0}" -eq 1 ]]; then
        # Find the requested inventory, including the skill name for a list of bundled references.
        for index in "${!manifest_cache_keys[@]}"; do
            # An exact match keeps this worker on the same list as its peers. A miss reads the manifest below.
            if [[ "${manifest_cache_keys[index]}" == "$key" ]]; then
                printf '%s\n' "${manifest_cache_values[index]}"
                return 0
            fi
        done
    fi
    node - "$MANIFEST_PATH" "$@" <<'NODE'
const fs = require("node:fs");

const manifestPath = process.argv[2];
const mode = process.argv[3];
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

// Find every installed skill folder that preflight must compare with the workflow source.
if (mode === "skill-roots") {
  const roots = [
    ...new Set(
      Object.values(manifest.agents || {})
        .map((agent) =>
          typeof agent.skills_dir === "string"
            ? agent.skills_dir.replace(/\/$/, "")
            : "",
        )
        .filter(Boolean),
    ),
  ];
  // A folder shared by several agents needs only one comparison.
  for (const root of roots) console.log(root);
  process.exit(0);
}

// Use the instruction files the manifest assigns to agents so a new agent joins the same checks.
if (mode === "instruction-files") {
  const files = [
    ...new Set(
      Object.values(manifest.agents || {})
        .map((agent) =>
          typeof agent.instruction_file === "string"
            ? agent.instruction_file
            : "",
        )
        .filter(Boolean),
    ),
  ];
  // List each shared instruction file once to avoid duplicate warnings.
  for (const file of files) console.log(file);
  process.exit(0);
}

// Use the canonical list to decide which skills each installation must provide.
if (mode === "supported-skills") {
  // Each name becomes a separate installation check. An absent list supplies no names.
  for (const skill of manifest.skills?.canonical || []) console.log(skill);
  process.exit(0);
}

// Check the references shipped with a skill alongside its main instructions.
if (mode === "skill-files") {
  const skillName = process.argv[4];
  const canonical = manifest.skills?.canonical;
  const references = manifest.skills?.references || {};
  // An unknown skill must fail discovery before an empty result can hide missing files.
  if (!Array.isArray(canonical) || !canonical.includes(skillName)) {
    process.stderr.write(`unknown skill: ${skillName}\n`);
    process.exit(2);
  }
  // A skill with no listed references still needs its SKILL.md.
  const referenceFiles = Array.isArray(references[skillName])
    ? references[skillName].filter((value) => typeof value === "string")
    : [];
  const files = [
    "SKILL.md",
    ...referenceFiles,
  ];
  // Report paths separately so the shell can identify exactly which installed file is missing.
  for (const file of files) console.log(file);
  process.exit(0);
}

process.stderr.write(`unknown manifest_eval mode: ${mode}\n`);
process.exit(1);
NODE
}

# Workers share these manifest responses for the duration of one preflight run.
manifest_cache_keys=()
manifest_cache_values=()
manifest_cache_ready=0
# Collect the common lists before parallel checks begin so each worker checks the same set of files.
cache_manifest_inventory() {
    local mode skill key value
    manifest_cache_ready=0
    # The version and consistency checks need the installed skill roots, instruction files and supported skills.
    for mode in skill-roots instruction-files supported-skills; do
        # Cache only successful reads so a failed lookup cannot be mistaken for an empty inventory.
        if value=$(manifest_eval "$mode"); then
            manifest_cache_keys+=("$mode")
            manifest_cache_values+=("$value")
        fi
    done
    # Collect the files for each shipped skill, including any references installed alongside it.
    while IFS= read -r skill; do
        # An empty list means there is no skill to look up.
        [[ -n "$skill" ]] || continue
        key="skill-files $skill"
        # If a skill cannot be read now, let the worker retry when it compares installed copies.
        if value=$(manifest_eval skill-files "$skill"); then
            manifest_cache_keys+=("$key")
            manifest_cache_values+=("$value")
        fi
    done < <(manifest_eval supported-skills)
    manifest_cache_ready=1
}

# Workers record results in separate files. The parent prints them in report order, expanding warnings and failures even without --verbose.
#
# To include a new check in the report
# - Call section with its display name, then record each result with pass, fail, warn or skip.
# - Add the phase, title and summary to phase_for, display_for and collapsed_desc_for.
# - Include the section in _compute_widths so its label fits the terminal layout.

# ── Capability detection ─────────────────────────────────────────────
_is_tty=0
[[ -t 1 ]] && _is_tty=1
preflight_heartbeat_seconds=10

_use_color=1
# An explicit no-color preference keeps copied output free of terminal escape codes.
if [[ -n "$no_color" ]] || [[ -n "${NO_COLOR:-}" ]]; then
    _use_color=0
# CI output stays plain unless the caller explicitly forces color.
elif [[ "${CI:-}" == "true" ]] && [[ -z "${FORCE_COLOR:-}" ]]; then
    _use_color=0
# Redirected output stays plain unless the caller explicitly requests color.
elif [[ "$_is_tty" -eq 0 ]] && [[ -z "${FORCE_COLOR:-}" ]]; then
    _use_color=0
fi
# A terminal without enough color support receives the plain report format.
if [[ "$_use_color" -eq 1 ]] && command -v tput >/dev/null 2>&1; then
    _color_count=$(tput colors 2>/dev/null || echo 0)
    [[ "$_color_count" -lt 8 ]] && _use_color=0
fi

# Use colored verdicts only after terminal support and caller preferences allow them.
if [[ "$_use_color" -eq 1 ]]; then
    R=$'\033[0;31m'; G=$'\033[0;32m'; Y=$'\033[0;33m'; CY=$'\033[0;36m'
    DIM=$'\033[2m'; BOLD=$'\033[1m'; RST=$'\033[0m'
else
    R=''; G=''; Y=''; CY=''; DIM=''; BOLD=''; RST=''
fi

_use_ascii=0
# The ASCII option uses portable report markers for limited terminals.
if [[ -n "$ascii_mode" ]]; then
    _use_ascii=1
# A non-UTF-8 locale receives ASCII markers so report status remains readable.
elif [[ "${LANG:-}${LC_ALL:-}" != *UTF-8* ]] && [[ "${LANG:-}${LC_ALL:-}" != *utf8* ]]; then
    _use_ascii=1
fi

# Use portable status symbols when --ascii or the terminal locale rules out UTF-8.
if [[ "$_use_ascii" -eq 1 ]]; then
    GLYPH_PASS='+'; GLYPH_FAIL='x'; GLYPH_WARN='!'; GLYPH_SKIP='-'
    RULE_TOP='='; RULE_MID='-'; GUIDE='|'
else
    GLYPH_PASS='✓'; GLYPH_FAIL='✗'; GLYPH_WARN='⚠'; GLYPH_SKIP='⊘'
    RULE_TOP='━'; RULE_MID='─'; GUIDE='│'
fi


# Terminal width (overridden by COLUMNS, then tput cols, then 80).
_term_cols=${COLUMNS:-}
# Without an explicit width, discover one before sizing report columns.
if [[ -z "$_term_cols" ]]; then
    # An interactive terminal can supply its width; redirected output uses the fixed fallback.
    if [[ "$_is_tty" -eq 1 ]] && command -v tput >/dev/null 2>&1; then
        _term_cols=$(tput cols 2>/dev/null || echo 80)
    else
        _term_cols=80
    fi
fi
[[ "$_term_cols" -lt 40 ]] && _term_cols=40

# ── Ledger setup ─────────────────────────────────────────────────────
LEDGER_DIR=$(mktemp -d -t preflight.XXXXXX)
LEDGER="$LEDGER_DIR/ledger.tsv"
: > "$LEDGER"

# Even a failed diagnostic pipeline can end preflight early. The EXIT trap prints the remaining results before cleanup.
_render_done=0
# Finish the captured report and preserve a failing exit when any check failed or the command was interrupted.
# shellcheck disable=SC2329 # -- Called by the EXIT trap below.
_on_exit() {
    # Bash functions share callers' local names. Using rc here would let _emit_section_row overwrite the exit status while printing the report.
    local _exit_rc=$?
    # A worker stopped before Bash replaces its forked shell inherits this trap. Only the main process may print the report and delete its files.
    [[ "$BASHPID" -eq "$$" ]] || return 0
    [[ "$_exit_rc" =~ ^[0-9]+$ ]] || _exit_rc=0
    stop_preflight_workers
    # A crash or interruption can end the run before a check records a failure. Make the incomplete run visible in the report.
    if [[ "$_exit_rc" -ne 0 && "${errors:-0}" -eq 0 ]]; then
        section "Preflight runner"
        fail "Preflight stopped before every check completed (exit $_exit_rc)"
    fi
    # Render the final report once even when a failed check exits through the shell trap.
    if [[ "$_render_done" -eq 0 ]]; then
        _render_done=1
        # A display error must leave the original failure status intact.
        {
            _emit_header_once
            _record_section_elapsed
            # A pending section still needs its final verdict before the report footer appears.
            if [[ -n "$current_section" ]]; then
                _emit_section_row "$current_section"
                current_section=""
            fi
            _emit_footer
        } 2>&1 || true
    fi
    rm -rf "$LEDGER_DIR" 2>/dev/null || true
    # Recorded failures must produce a failing exit even when the last shell command succeeded.
    if [[ "${errors:-0}" -gt 0 ]] && [[ "$_exit_rc" -eq 0 ]]; then
        _exit_rc=1
    fi
    exit "$_exit_rc"
}
trap '_on_exit' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

errors=0
warnings=0
checks=0

# Millisecond-precision timing with portable fallback (macOS date lacks %N).
if date +%s%N 2>/dev/null | grep -qv N; then
    # Use the system clock to give the developer subsecond timings without starting another process for Node.
    now_ms() { echo $(( $(date +%s%N) / 1000000 )); }
# Node supplies timing when the preferred shell clock is unavailable.
elif command -v node >/dev/null 2>&1; then
    # On systems such as macOS, retain millisecond timing using Node's clock.
    now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }
else
    # With only whole seconds available, the report still uses its usual time units.
    now_ms() { echo $(( $(date +%s) * 1000 )); }
fi
# Show elapsed time in seconds with one decimal place next to each check.
fmt_elapsed() {
    local ms=$(( $1 ))
    # A clock correction during a run can move time backwards. Show 0.0s in that case.
    if (( ms < 0 )); then ms=0; fi
    local secs=$(( ms / 1000 ))
    local frac=$(( (ms % 1000) / 100 ))
    printf '%d.%ds' "$secs" "$frac"
}

preflight_start=$(now_ms)
section_start=$(now_ms)
current_section=""

# Capture the duration for the report before a worker starts a new section or finishes.
_record_section_elapsed() {
    # Record elapsed time only after a real report section has started.
    if [[ -n "$current_section" ]]; then
        local now elapsed
        now=$(now_ms)
        elapsed=$(( now - section_start ))
        printf 'ELAPSED\t%s\t%d\n' "$current_section" "$elapsed" >> "$LEDGER"
    fi
    return 0
}

# Finish timing the current section and select the next one in this job's report.
section() {
    _record_section_elapsed
    # Only the parent writes to the terminal. Workers save their results for the combined report.
    if [[ "${preflight_worker:-0}" -eq 0 ]]; then
        _emit_header_once
    fi
    # Finish the previous section before displaying the next group of checks.
    if [[ "${preflight_worker:-0}" -eq 0 && -n "$current_section" ]]; then
        _emit_section_row "$current_section"
    fi
    current_section="$1"
    section_start=$(now_ms)
    printf 'SECTION\t%s\n' "$current_section" >> "$LEDGER"
    local phase
    phase=$(phase_for "$1")
    # Workers can finish in any order, so only the parent decides when to print a new group heading.
    if [[ "${preflight_worker:-0}" -eq 0 ]]; then
        _emit_phase_if_changed "$phase"
    fi
    return 0
}

# Keep a multiline diagnostic in one report row by replacing newlines with a visible separator.
_one_line() { printf '%s' "${1//$'\n'/ | }"; }
# Record one successful check for the current report section and final tally.
# shellcheck disable=SC2329 # -- Invoked by check_* functions in the generated worker.
pass()  { checks=$((checks + 1)); printf 'ROW\tPASS\t%s\t%s\n' "$current_section" "$(_one_line "$1")" >> "$LEDGER"; }
# Record one failed check so the report explains the failure and the command exits unsuccessfully.
fail()  { checks=$((checks + 1)); errors=$((errors + 1)); printf 'ROW\tFAIL\t%s\t%s\n' "$current_section" "$(_one_line "$1")" >> "$LEDGER"; }
# Record one successful check with a warning so maintenance work stays visible without failing preflight.
# shellcheck disable=SC2329 # -- Invoked by check_* functions in the generated worker.
warn()  { checks=$((checks + 1)); warnings=$((warnings + 1)); printf 'ROW\tWARN\t%s\t%s\n' "$current_section" "$(_one_line "$1")" >> "$LEDGER"; }
# Record an unexecuted check without counting it as successful verification.
# shellcheck disable=SC2329 # -- Invoked by check_* functions in the generated worker.
skip()  { printf 'ROW\tSKIP\t%s\t%s\n' "$current_section" "$(_one_line "$1")" >> "$LEDGER"; }
# Record a warning-only note without increasing the number of executed checks.
# shellcheck disable=SC2329 # -- Invoked by check_* functions in the generated worker.
note()  { warnings=$((warnings + 1)); printf 'ROW\tWARN\t%s\t%s\n' "$current_section" "$(_one_line "$1")" >> "$LEDGER"; }

# Attach command output to the current section for --verbose runs and for sections with a failure or warning.
details_pipe() {
    # Preserve captured diagnostic lines under the section the developer will expand.
    while IFS= read -r line; do
        printf 'DETAIL\t%s\t%s\n' "$current_section" "$line" >> "$LEDGER"
    done
}

# Capture a long command's diagnostics and exit status while enforcing the configured timeout.
# shellcheck disable=SC2329 # -- Invoked by check_* functions in the generated worker.
run_command_capture_with_timeout() {
    local __output_var="$1"
    local __status_var="$2"
    local timeout_seconds="$3"
    local progress_label="$4"
    shift 4
    local output status
    local operator_progress_fd=""
    local -a command_runner_arguments=(
        scripts/preflight-command-runner.mjs
        --timeout-seconds "$timeout_seconds"
        --heartbeat-seconds "$preflight_heartbeat_seconds"
        --label "$progress_label"
    )

    # A terminal can show elapsed time separately so the test parser sees only the command's output.
    if [[ "$_is_tty" -eq 1 ]]; then
        exec {operator_progress_fd}>&1
        command_runner_arguments+=(--progress-fd "$operator_progress_fd")
    fi
    command_runner_arguments+=(-- "$@")

    output="$(node "${command_runner_arguments[@]}" 2>&1)" && status=0 || status=$?

    # Close the progress channel after this command. Redirected runs never opened one.
    if [[ -n "$operator_progress_fd" ]]; then
        exec {operator_progress_fd}>&-
    fi

    printf -v "$__output_var" '%s' "$output"
    printf -v "$__status_var" '%s' "$status"
}

# Group related checks under a heading in the final report, regardless of which worker finished first.
phase_for() {
    case "$1" in
        "Shell Scripts"|"TypeScript") printf 'STATIC' ;;
        "ADR Enforcement"|"Gruff Policy") printf 'POLICY' ;;
        "Agent Config Parity"|"Skill and Reference Versions"|"Version Consistency") printf 'CONFIG INTEGRITY' ;;
        "Skill Static Contracts"|"Reference Budgets"|"Cross-Agent Consistency"|"Instruction Parity Contract"|"Instruction File Quality") printf 'CONTRACTS' ;;
        "Tests"|"Dependency Audit"|"Browser Tool Pins") printf 'TESTS' ;;
        "GOAT Flow Audit"|"Learning-Loop Schema"|"Doc/Code Drift"|"Content Drift"|"Skill Docs Sync"|"Skill SKILL.md Parity") printf 'DRIFT' ;;
        "Path Integrity"|"Markdown Links"|"Package README Links") printf 'LINKS' ;;
        *) printf 'OTHER' ;;
    esac
}

# Choose the short name shown beside each section's status in the terminal.
display_for() {
    case "$1" in
        "Shell Scripts") printf 'Shell scripts' ;;
        "TypeScript") printf 'TypeScript' ;;
        "ADR Enforcement") printf 'ADR enforcement' ;;
        "Gruff Policy") printf 'Gruff policy' ;;
        "Agent Config Parity") printf 'Agent config parity' ;;
        "Skill and Reference Versions") printf 'Skill versions' ;;
        "Version Consistency") printf 'Version consistency' ;;
        "Skill Static Contracts") printf 'Skill static' ;;
        "Reference Budgets") printf 'Reference budgets' ;;
        "Cross-Agent Consistency") printf 'Cross-agent' ;;
        "Instruction Parity Contract") printf 'Instruction parity' ;;
        "Instruction File Quality") printf 'Instruction quality' ;;
        "Tests") printf 'Test suite' ;;
        "Dependency Audit") printf 'Dependency audit' ;;
        "Browser Tool Pins") printf 'Browser pins' ;;
        "GOAT Flow Audit") printf 'GOAT flow audit' ;;
        "Learning-Loop Schema") printf 'Learning-loop schema' ;;
        "Content Drift") printf 'Content drift' ;;
        "Doc/Code Drift") printf 'Doc/code drift' ;;
        "Skill Docs Sync") printf 'Skill docs sync' ;;
        "Skill SKILL.md Parity") printf 'Skill SKILL.md parity' ;;
        "Path Integrity") printf 'Path integrity' ;;
        "Markdown Links") printf 'Markdown links' ;;
        "Package README Links") printf 'Package README' ;;
        *) printf '%s' "$1" ;;
    esac
}

# Summarise what ran when the terminal shows just one row per section.
collapsed_desc_for() {
    case "$1" in
        "Shell Scripts") printf 'bash syntax + shellcheck' ;;
        "TypeScript") printf 'build · lint · knip · prettier' ;;
        "ADR Enforcement") printf 'no removed patterns' ;;
        "Gruff Policy") printf 'no disabled rules · warning-debt ratchet' ;;
        "Agent Config Parity") printf 'claude · codex · antigravity · copilot' ;;
        "Skill and Reference Versions") printf 'templates + installed match version' ;;
        "Version Consistency") printf 'package.json · config.yaml' ;;
        "Skill Static Contracts") printf 'skill wording and structure' ;;
        "Reference Budgets") printf 'ADR-023 headroom' ;;
        "Cross-Agent Consistency") printf 'execution loop · router table' ;;
        "Instruction Parity Contract") printf 'agent files share contract' ;;
        "Instruction File Quality") printf 'within line budget · no encyclopedia' ;;
        "Tests") printf 'selected package test command' ;;
        "Dependency Audit") printf 'npm audit' ;;
        "Browser Tool Pins") printf 'browser-use · Playwright vs PyPI' ;;
        "GOAT Flow Audit") printf 'all checks' ;;
        "Learning-Loop Schema") printf 'footguns + lessons valid' ;;
        "Content Drift") printf 'cold-path content lint · view-name drift' ;;
        "Doc/Code Drift") printf 'arch counts · setup IDs · code-map' ;;
        "Skill Docs Sync") printf 'templates match installed' ;;
        "Skill SKILL.md Parity") printf 'all installed match' ;;
        "Path Integrity") printf 'internal refs resolve' ;;
        "Markdown Links") printf 'all markdown links resolve' ;;
        "Package README Links") printf 'relative paths · packed files' ;;
        *) printf '' ;;
    esac
}

# Keep the title and column widths consistent across the report.
# Measure the full set of known sections once, even if this checkout skips some of the checks.

_widths_computed=0
_header_printed=0
_last_phase=""
NAME_W=10
DESC_W=10
ELAPSED_W=6
BLOCK_W=70
SHOW_DESC=1
SHOW_ELAPSED=1
RULE_TOP_LINE=""
RULE_MID_LINE=""

# Draw the horizontal rules around the preflight title and final verdict.
_repeat() {
    local ch="$1" n="$2" out=""
    local i=0
    # Match the chosen report width so the separator stays on one terminal line.
    while (( i < n )); do out+="$ch"; i=$((i + 1)); done
    printf '%s' "$out"
}

# Pad labels by character count in UTF-8 locales because printf measures the bytes in the middle dot and ellipsis.
_pad_right() {
    local s="$1" w="$2" len=${#1}
    printf '%s' "$s"
    # Pad short labels so neighboring report columns remain aligned.
    if (( len < w )); then printf '%*s' $((w - len)) ''; fi
}
# Right-align short values so elapsed-time and count columns remain easy to compare.
_pad_left() {
    local s="$1" w="$2" len=${#1}
    # Pad short values so elapsed times line up along their right edge.
    if (( len < w )); then printf '%*s' $((w - len)) ''; fi
    printf '%s' "$s"
}

# Shorten long report labels to the column width and mark the cut where space allows.
_truncate() {
    local s="$1" w="$2"
    # A label that already fits can be shown without losing information.
    if (( ${#s} <= w )); then
        printf '%s' "$s"
    # Very narrow columns show only the available characters without overrunning the terminal.
    elif (( w <= 1 )); then
        printf '%s' "${s:0:w}"
    else
        local head=$((w - 1))
        # ASCII output uses a plain truncation marker for the shortened label.
        if [[ "$_use_ascii" -eq 1 ]]; then
            printf '%s.' "${s:0:head}"
        else
            printf '%s…' "${s:0:head}"
        fi
    fi
}

# Keep columns aligned in ASCII locales, where a middle dot can count as two bytes.
_ascii_safe() {
    # A plus sign keeps each separator one character wide when --ascii is set or UTF-8 is unavailable.
    if [[ "$_use_ascii" -eq 1 ]]; then
        printf '%s' "${1//·/+}"
    else
        printf '%s' "$1"
    fi
}

# Choose a layout once so the same columns line up throughout the report.
_compute_widths() {
    [[ "$_widths_computed" -eq 1 ]] && return 0
    _widths_computed=1
    local sec disp d
    local known=(
        "Shell Scripts" "TypeScript"
        "ADR Enforcement" "Gruff Policy"
        "Agent Config Parity" "Skill and Reference Versions" "Version Consistency"
        "Skill Static Contracts" "Cross-Agent Consistency"
        "Reference Budgets"
        "Instruction Parity Contract" "Instruction File Quality"
        "Tests" "Browser Tool Pins"
        "GOAT Flow Audit" "Learning-Loop Schema" "Content Drift" "Doc/Code Drift"
        "Skill Docs Sync" "Skill SKILL.md Parity"
        "Path Integrity" "Markdown Links" "Package README Links"
    )
    # Measure known section labels before choosing a layout that fits the terminal.
    for sec in "${known[@]}"; do
        disp=$(_ascii_safe "$(display_for "$sec")")
        d=$(_ascii_safe "$(collapsed_desc_for "$sec")")
        (( ${#disp} > NAME_W )) && NAME_W=${#disp}
        (( ${#d} > DESC_W )) && DESC_W=${#d}
    done
    (( NAME_W > 24 )) && NAME_W=24
    (( DESC_W > 40 )) && DESC_W=40

    local fixed=$((2 + 1 + 1))
    local row_full=$((fixed + NAME_W + 2 + DESC_W + 2 + ELAPSED_W))
    SHOW_DESC=1
    SHOW_ELAPSED=1
    # Hide optional descriptions when the full report row would exceed the terminal width.
    if (( row_full > _term_cols )); then SHOW_DESC=0; fi
    # Hide elapsed time when even the reduced row is too wide for the terminal.
    if (( fixed + NAME_W + 2 + ELAPSED_W > _term_cols )); then SHOW_ELAPSED=0; fi

    BLOCK_W=$row_full
    (( SHOW_DESC == 0 )) && BLOCK_W=$((fixed + NAME_W + 2 + ELAPSED_W))
    (( SHOW_ELAPSED == 0 && SHOW_DESC == 0 )) && BLOCK_W=$((fixed + NAME_W))
    (( SHOW_ELAPSED == 0 && SHOW_DESC == 1 )) && BLOCK_W=$((fixed + NAME_W + 2 + DESC_W))
    (( BLOCK_W > _term_cols )) && BLOCK_W=$_term_cols
    (( BLOCK_W < 30 )) && BLOCK_W=30

    RULE_TOP_LINE=$(_repeat "$RULE_TOP" "$BLOCK_W")
    RULE_MID_LINE=$(_repeat "$RULE_MID" "$BLOCK_W")
}

# Identify the checkout at the top of the report, even if a failure stops preflight early.
_emit_header_once() {
    [[ "$_header_printed" -eq 1 ]] && return 0
    _header_printed=1
    _compute_widths

    local repo_name branch pkg_version version_label title
    repo_name=$(basename "$ROOT_DIR")
    branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || true)
    version_label=""
    # Read the project version when a package manifest is available for the heading.
    if [[ -f package.json ]]; then
        pkg_version=$(grep -oE '"version":[[:space:]]*"[^"]+"' package.json | head -1 | sed -E 's/.*"([^"]+)"$/\1/' || true)
        # A package without a readable version still gets a heading, with the version label omitted.
        [[ -n "${pkg_version:-}" ]] && version_label="v$pkg_version"
    fi
    title=" preflight · $repo_name"
    # Keep the repository name visible even when Git cannot supply a branch.
    [[ -n "$branch" ]] && title+=" · $branch"
    title=$(_ascii_safe "$title")

    printf '%s%s%s\n' "$DIM" "$RULE_TOP_LINE" "$RST"
    # Include the discovered version so the developer knows which checkout was checked.
    if [[ -n "$version_label" ]]; then
        local title_len=${#title}
        local ver_len=${#version_label}
        local pad=$(( BLOCK_W - title_len - ver_len - 1 ))
        (( pad < 1 )) && pad=1
        local ver_pad
        ver_pad=$(_repeat ' ' "$pad")
        printf '%s%s%s%s%s%s%s\n' "$CY" "$title" "$RST" "$ver_pad" "$DIM" "$version_label" "$RST"
    else
        printf '%s%s%s\n' "$CY" "$title" "$RST"
    fi
    printf '%s%s%s\n' "$DIM" "$RULE_TOP_LINE" "$RST"
}

# Separate groups of checks such as TESTS and DRIFT in the terminal report.
_emit_phase_if_changed() {
    local phase="$1"
    # Adjacent sections in the same phase share a single heading.
    if [[ "$phase" != "$_last_phase" ]]; then
        printf '\n %s%s%s\n' "$DIM" "$phase" "$RST"
        _last_phase="$phase"
    fi
    return 0
}

# Show the section's most severe result. Expand individual checks and diagnostics for failures, warnings and --verbose runs.
_emit_section_row() {
    local sec="$1"
    # An empty section name means there is no row ready to print.
    [[ -z "$sec" ]] && return 0
    _compute_widths

    local agg status rc el
    agg=$(awk -F '\t' -v target="$sec" '
        BEGIN { st="EMPTY"; rc=0 }
        $1=="SECTION" { in_t=($2==target); next }
        !in_t { next }
        $1=="ROW" {
            rc++
            # A failed check makes this section fail in the developer report.
            if ($2=="FAIL") st="FAIL"
            # A warning remains visible unless the section already contains a failure.
            else if ($2=="WARN" && st!="FAIL") st="WARN"
            # A pass cannot hide an earlier warning or failure in the section summary.
            else if ($2=="PASS" && st!="FAIL" && st!="WARN") st="PASS"
            # A skipped-only section reports missing coverage rather than a passed check.
            else if ($2=="SKIP" && st=="EMPTY") st="SKIP"
        }
        END { printf "%s\t%d", st, rc }
    ' "$LEDGER")
    status="${agg%%$'\t'*}"
    rc="${agg##*$'\t'}"

    el=$(awk -F '\t' -v target="$sec" '$1=="ELAPSED" && $2==target { print $3; exit }' "$LEDGER")
    # A job that stopped before it recorded its duration gets the default elapsed label.
    [[ -z "$el" ]] && el=0

    local glyph color disp desc elapsed_str
    case "$status" in
        FAIL)       glyph="$GLYPH_FAIL"; color="$R" ;;
        WARN)       glyph="$GLYPH_WARN"; color="$Y" ;;
        SKIP|EMPTY) glyph="$GLYPH_SKIP"; color="$DIM" ;;
        *)          glyph="$GLYPH_PASS"; color="$G" ;;
    esac
    disp=$(_ascii_safe "$(display_for "$sec")")
    desc=$(_ascii_safe "$(collapsed_desc_for "$sec")")
    elapsed_str=$(fmt_elapsed "$el")
    disp=$(_truncate "$disp" "$NAME_W")
    desc=$(_truncate "$desc" "$DESC_W")

    printf '  %s%s%s  ' "$color" "$glyph" "$RST"
    _pad_right "$disp" "$NAME_W"
    # Show the description only when the computed layout has room for it.
    if (( SHOW_DESC == 1 )); then
        printf '  '
        _pad_right "$desc" "$DESC_W"
    fi
    # Show elapsed time only when that column fits the terminal.
    if (( SHOW_ELAPSED == 1 )); then
        printf '  %s' "$DIM"
        _pad_left "$elapsed_str" "$ELAPSED_W"
        printf '%s' "$RST"
    fi
    printf '\n'

    local expand=0
    (( verbose == 1 )) && expand=1
    [[ "$status" == "FAIL" || "$status" == "WARN" ]] && expand=1
    # Expanded sections show captured details only when rows are available.
    if (( expand == 1 )) && (( rc > 0 )); then
        printf '     %s%s%s\n' "$DIM" "$GUIDE" "$RST"
        awk -F '\t' -v target="$sec" '
            BEGIN { in_target = 0 }
            $1 == "SECTION" { in_target = ($2 == target); next }
            !in_target { next }
            $1 == "ROW"    { printf "ROW\t%s\t%s\n", $2, $4 }
            $1 == "DETAIL" { printf "DETAIL\t%s\n", $3 }
        ' "$LEDGER" | while IFS=$'\t' read -r kind a b; do
            # A verdict row needs its own status marker beneath the expanded section.
            if [[ "$kind" == "ROW" ]]; then
                local sub_glyph sub_color
                case "$a" in
                    FAIL) sub_glyph="$GLYPH_FAIL"; sub_color="$R" ;;
                    WARN) sub_glyph="$GLYPH_WARN"; sub_color="$Y" ;;
                    SKIP) sub_glyph="$GLYPH_SKIP"; sub_color="$DIM" ;;
                    *)    sub_glyph="$GLYPH_PASS"; sub_color="$G" ;;
                esac
                printf '     %s%s%s  %s%s%s  %s\n' "$DIM" "$GUIDE" "$RST" "$sub_color" "$sub_glyph" "$RST" "$b"
            # Indent diagnostic text beneath its check instead of showing another verdict.
            elif [[ "$kind" == "DETAIL" ]]; then
                printf '     %s%s%s        %s%s%s\n' "$DIM" "$GUIDE" "$RST" "$DIM" "$a" "$RST"
            fi
        done
        printf '     %s%s%s\n' "$DIM" "$GUIDE" "$RST"
    fi
    return 0
}

# Show the final verdict, check and warning counts, and elapsed time after the last section.
# shellcheck disable=SC2329 # -- Called by _on_exit through the EXIT trap.
_emit_footer() {
    _compute_widths
    local total_elapsed verdict verdict_color sep warning_label
    total_elapsed=$(fmt_elapsed $(( $(now_ms) - preflight_start )))
    # Any recorded error makes the final preflight verdict fail.
    if [[ "$errors" -gt 0 ]]; then
        verdict="FAIL"; verdict_color="$R"
    # Warnings remain visible in a successful verdict without becoming errors.
    elif [[ "$warnings" -gt 0 ]]; then
        verdict="PASS (with warnings)"; verdict_color="$Y"
    else
        verdict="PASS"; verdict_color="$G"
    fi
    sep="·"
    [[ "$_use_ascii" -eq 1 ]] && sep="+"
    warning_label="warning"
    [[ "$warnings" -ne 1 ]] && warning_label="warnings"
    printf '%s%s%s\n' "$DIM" "$RULE_MID_LINE" "$RST"
    printf ' %s%s%s%s   %d checks %s %d %s %s %s%s\n' \
        "$BOLD" "$verdict_color" "$verdict" "$RST" \
        "$checks" "$sep" "$warnings" "$warning_label" "$sep" "$total_elapsed" "$RST"
    printf '%s%s%s\n' "$DIM" "$RULE_MID_LINE" "$RST"
}

# Check shell scripts for syntax and lint errors before relying on them for setup or maintenance.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_shell() {
# ── Shell Scripts ────────────────────────────────────────────────────
section "Shell Scripts"
# Include Bash's diagnostics when a broken script prevents the syntax check from completing.
if syntax_output=$(bash scripts/maintenance/check-shell-syntax.sh 2>&1); then
    pass "Bash syntax (scripts)"
else
    fail "Bash syntax check (scripts)"
    printf '%s\n' "$syntax_output" | details_pipe
fi

# A missing ShellCheck leaves lint unverified and adds installation guidance to the report.
if command -v shellcheck >/dev/null 2>&1; then
    # A lint failure points to the command developers can rerun for the full list of issues.
    if shellcheck --exclude=SC2001 scripts/*.sh scripts/maintenance/*.sh scripts/installers/*.sh >/dev/null 2>&1; then
        pass "Shellcheck (scripts)"
    else
        fail "Shellcheck (scripts) - run shellcheck --exclude=SC2001 scripts/*.sh scripts/maintenance/*.sh scripts/installers/*.sh for details"
    fi
else
    warn "Shellcheck not installed - run: bash scripts/setup-initial.sh"
fi


return 0
}

# Compare installed agent settings, skill versions and instruction files with the rules shipped in this checkout.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_contracts() {
# ── Agent Config Parity ──────────────────────────────────────────────
section "Agent Config Parity"
agent_config_output=$(
    node - "$MANIFEST_PATH" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const manifestPath = process.argv[2];
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

// Treat a missing or blank path as an unavailable config so the report can name the affected agent.
function exists(file) {
  return typeof file === "string" && file.length > 0 && fs.existsSync(file);
}

// Match the installed settings format to the template shipped for this agent.
function templateForSettings(agentId, settingsPath) {
  const ext = path.posix.extname(settingsPath).replace(/^\./, "");
  return `workflow/hooks/agent-config/${agentId}.${ext}`;
}

// Locate the shipped template when hooks have a separate configuration file.
function templateForHookConfig(agentId) {
  return `workflow/hooks/agent-config/${agentId}-hooks.json`;
}

// Render a missing setting consistently so differences in key order cannot change the diagnostic.
function stableJson(value) {
  // Preserve the order of list settings when showing the expected value.
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  // Sort object keys so repeated runs show the same expected setting.
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

// Decide whether an installed setting meets the template while allowing the user's additional entries.
function covers(actual, required) {
  // The installed list may contain local additions and still needs every required entry, in any order.
  if (Array.isArray(required)) {
    return (
      Array.isArray(actual) &&
      required.every((item) => actual.some((candidate) => covers(candidate, item)))
    );
  }
  // An extra local setting is fine as long as each required key still has the expected value.
  if (required && typeof required === "object") {
    return (
      actual &&
      typeof actual === "object" &&
      !Array.isArray(actual) &&
      Object.keys(required).every(
        (key) => Object.hasOwn(actual, key) && covers(actual[key], required[key]),
      )
    );
  }
  return Object.is(actual, required);
}

// Format the value the user needs to restore in an installed config.
function describeValue(value) {
  // Show text as it appears in the settings, without an extra layer of JSON quoting.
  if (typeof value === "string") return value;
  return stableJson(value);
}

// Collect all missing settings with their locations so one preflight run can guide the repair.
function collectMissing(required, actual, location, missing) {
  // List settings can include local choices alongside the required template entries.
  if (Array.isArray(required)) {
    // A missing or replaced list needs a single location in the report before individual items can be checked.
    if (!Array.isArray(actual)) {
      missing.push(`${location} is not an array`);
      return;
    }
    // Check each required entry independently so users can keep other items in their list.
    for (const item of required) {
      // Only an entry missing from the entire installed list needs to be restored.
      if (!actual.some((candidate) => covers(candidate, item))) {
        missing.push(`${location} missing ${describeValue(item)}`);
      }
    }
    return;
  }
  // Nested settings need a path that tells the user which group to edit.
  if (required && typeof required === "object") {
    // A missing group makes its child settings unavailable. Report the group once.
    if (!actual || typeof actual !== "object" || Array.isArray(actual)) {
      missing.push(`${location} is not an object`);
      return;
    }
    // Inspect only keys the template requires so unrelated settings remain the user's choice.
    for (const [key, value] of Object.entries(required)) {
      // Report a missing key by name. For an existing key, check the setting itself.
      if (!Object.hasOwn(actual, key)) {
        missing.push(`${location}.${key} missing`);
      } else {
        collectMissing(value, actual[key], `${location}.${key}`, missing);
      }
    }
    return;
  }
  // A changed scalar can disable a required setting even when its key is still present.
  if (!Object.is(actual, required)) {
    missing.push(`${location} expected ${describeValue(required)}`);
  }
}

// Compare installed JSON settings with the shipped requirements. An empty result means all required entries are present.
function compareJson(templatePath, installedPath) {
  const required = JSON.parse(fs.readFileSync(templatePath, "utf8"));
  const installed = JSON.parse(fs.readFileSync(installedPath, "utf8"));
  const missing = [];
  collectMissing(required, installed, "$", missing);
  return missing;
}

// Read simple TOML settings in a common format so differences in spacing do not hide a missing setting.
function normalizeTomlEntries(file) {
  let section = "";
  const entries = [];
  // Ignore comments and blank lines when comparing the settings an agent will use.
  for (const line of fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map((line) => line.replace(/\s*=\s*/g, " = ").replace(/\s+/g, " "))) {
    const sectionMatch = line.match(/^\[([A-Za-z0-9_.-]+)\]$/);
    // Keep the section name so a key in a different settings group cannot satisfy this requirement.
    if (sectionMatch) {
      section = sectionMatch[1];
      entries.push(`[${section}]`);
      continue;
    }
    const keyMatch = line.match(/^([A-Za-z0-9_.-]+) = (.*)$/);
    entries.push(keyMatch && section ? `${section}.${line}` : line);
  }
  return entries;
}

// List required TOML settings absent from the installed file, allowing additional local settings.
function compareToml(templatePath, installedPath) {
  const installed = new Set(normalizeTomlEntries(installedPath));
  return normalizeTomlEntries(templatePath)
    .filter((line) => !installed.has(line))
    .map((line) => `$ missing ${line}`);
}

// Read quoted path and mode pairs from an inline TOML table for the workspace check.
function parseTomlInlineStringTable(value) {
  const entries = [];
  const entryPattern = /"((?:\\.|[^"\\])*)"\s*=\s*"((?:\\.|[^"\\])*)"/gu;
  // A single settings line can grant access to multiple project paths.
  for (const match of value.matchAll(entryPattern)) {
    entries.push({ pattern: match[1], mode: match[2] });
  }
  return entries;
}

// Find the workspace paths Codex uses whether the user lists them inline or under a TOML section.
function collectCodexWorkspaceRootEntries(file) {
  const entries = [];
  let section = "";
  // Read the installed settings in order so a workspace rule stays attached to the right section.
  for (const rawLine of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const line = rawLine.replace(/#.*/, "").trim();
    // An empty line or a comment cannot name a project folder.
    if (!line) continue;
    const sectionMatch = line.match(/^\[([^\]]+)\]$/);
    // After a heading, interpret following entries in the new settings group.
    if (sectionMatch) {
      section = sectionMatch[1];
      continue;
    }
    const inlineMatch = line.match(/^":workspace_roots"\s*=\s*(\{.*\})$/);
    // An inline workspace table supplies all its path rules on this line.
    if (inlineMatch) {
      entries.push(...parseTomlInlineStringTable(inlineMatch[1]));
      continue;
    }
    // In a dedicated workspace section, each following setting can name another project path.
    if (section.endsWith('filesystem.":workspace_roots"')) {
      entries.push(...parseTomlInlineStringTable(line));
    }
  }
  return entries;
}

// Report exact workspace paths that no longer exist. Skip the current folder and patterns that can match multiple locations.
function collectMissingCodexExactWorkspaceRootPaths(installedPath) {
  return collectCodexWorkspaceRootEntries(installedPath)
    .map((entry) => entry.pattern)
    .filter((pattern) => pattern && pattern !== "." && !pattern.includes("*"))
    .filter((pattern) => !fs.existsSync(pattern));
}

// Compare each configuration in its own format and return an empty list when it meets the template.
function compareConfig(templatePath, installedPath) {
  // JSON agents may keep extra local entries alongside the required settings.
  if (templatePath.endsWith(".json")) return compareJson(templatePath, installedPath);
  // TOML settings can satisfy the template even when the user changes spacing or adds comments.
  if (templatePath.endsWith(".toml")) return compareToml(templatePath, installedPath);
  return fs.readFileSync(templatePath, "utf8").trimEnd() ===
    fs.readFileSync(installedPath, "utf8").trimEnd()
    ? []
    : ["$ content differs from template"];
}

// Keep the status separate from the explanation so the shell can count and display each check.
function emit(status, message) {
  console.log(`${status}\t${message}`);
}

let checked = 0;
// Check only agents the manifest supports. A missing agent list leaves this section with nothing to compare.
for (const [agentId, agent] of Object.entries(manifest.agents || {})) {
  const settingsPath =
    typeof agent.settings === "string" ? agent.settings : "";
  const hookConfigPath =
    typeof agent.hook_config_file === "string" ? agent.hook_config_file : "";
  const specs = [];

  // An agent without a settings path can still have a separate hook configuration.
  if (settingsPath) {
    specs.push({
      agentId,
      templatePath: templateForSettings(agentId, settingsPath),
      installedPath: settingsPath,
    });
  }
  // Compare hooks separately only when the agent stores them outside its main settings file.
  if (hookConfigPath && hookConfigPath !== settingsPath) {
    specs.push({
      agentId,
      templatePath: templateForHookConfig(agentId),
      installedPath: hookConfigPath,
    });
  }

  // Report each required file independently so a missing hook config does not hide a settings problem.
  for (const spec of specs) {
    checked += 1;
    // A missing shipped template prevents comparison even if the user has local settings.
    if (!exists(spec.templatePath)) {
      emit("FAIL", `${spec.agentId}: missing template ${spec.templatePath}`);
      continue;
    }
    // A shipped template alone cannot tell the user that setup installed the configuration.
    if (!exists(spec.installedPath)) {
      emit("FAIL", `${spec.agentId}: missing installed config ${spec.installedPath}`);
      continue;
    }
    try {
      const missing = compareConfig(spec.templatePath, spec.installedPath);
      // A Codex configuration can match its template but still point to a project that has moved.
      if (spec.agentId === "codex" && spec.installedPath.endsWith("config.toml")) {
        // Name every missing workspace path so the user can correct stale entries together.
        for (const missingPath of collectMissingCodexExactWorkspaceRootPaths(spec.installedPath)) {
          missing.push(`${spec.installedPath} lists absent exact workspace root ${missingPath}`);
        }
      }
      // A match means the installed config meets the checks for this format, including any required workspace paths.
      if (missing.length === 0) {
        emit(
          "PASS",
          `${spec.agentId}: ${spec.installedPath} includes required entries from ${spec.templatePath}`,
        );
      } else {
        const summary = missing.slice(0, 5).join("; ");
        const suffix = missing.length > 5 ? `; +${missing.length - 5} more` : "";
        emit(
          "FAIL",
          `${spec.agentId}: ${spec.installedPath} missing required entries from ${spec.templatePath}: ${summary}${suffix}`,
        );
      }
    } catch (error) {
      // Malformed JSON after a manual edit can prevent comparison. Name both files and let the other checks continue.
      emit(
        "FAIL",
        `${spec.agentId}: could not compare ${spec.templatePath} to ${spec.installedPath}: ${error.message}`,
      );
    }
  }
}

// Without declared config files, report a skip so the user knows no settings were verified.
if (checked === 0) emit("SKIP", "No agent config files declared in manifest");
NODE
)
# Translate each machine-produced result into the developer's preflight report.
while IFS=$'\t' read -r status message; do
    # Blank diagnostic rows contain no result and must not appear as checks.
    if [[ -z "${status:-}" ]]; then
        continue
    fi
    case "$status" in
        PASS) pass "$message" ;;
        FAIL) fail "$message" ;;
        SKIP) skip "$message" ;;
        *) fail "Agent config parity emitted unexpected result: $status $message" ;;
    esac
done <<< "$agent_config_output"

# ── Skill and Reference Versions ─────────────────────────────────────
section "Skill and Reference Versions"
skill_version=$(node -e "console.log(require('./package.json').version)" 2>/dev/null || true)
# Without a package version, preflight cannot compare installed skill versions.
if [[ -z "$skill_version" ]]; then
    note "Could not read version from package.json"
else
    template_fail=0
    # Inspect each canonical skill version before comparing installed copies.
    while IFS= read -r -d '' f; do
        ver=$(grep -o 'goat-flow-skill-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
        # A template version mismatch means the shipped skill contract is stale.
        if [[ "$ver" != "$skill_version" ]]; then
            fail "Skill template $f has version '$ver', expected '$skill_version'"
            template_fail=1
        fi
    done < <(find workflow/skills -maxdepth 2 -name 'SKILL.md' -print0)
    # Report template consistency only when no skill mismatch was found.
    if [[ "$template_fail" -eq 0 ]]; then
        pass "All workflow skill templates at version $skill_version"
    fi

    # Installed skill copies must also match
    installed_fail=0
    # Inspect every installed agent's skill directory for version drift.
    while IFS= read -r dir; do
        # A present agent directory supplies the installed skills to compare.
        if [[ -d "$dir" ]]; then
            # Check each installed skill instead of assuming one shared version.
            while IFS= read -r -d '' f; do
                ver=$(grep -o 'goat-flow-skill-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
                # A declared installed skill version must match the package version.
                if [[ -n "$ver" ]] && [[ "$ver" != "$skill_version" ]]; then
                    fail "Installed skill $f has version '$ver', expected '$skill_version'"
                    installed_fail=1
                fi
            done < <(find "$dir" -name 'SKILL.md' -print0)
        fi
    done < <(manifest_eval skill-roots)
    # Report installed skill consistency only after all inspected copies agree.
    if [[ "$installed_fail" -eq 0 ]]; then
        pass "All installed skills at version $skill_version"
    fi

    reference_fail=0
    # Check the shared reference templates used by installed skill workflows.
    while IFS= read -r -d '' f; do
        ver=$(grep -o 'goat-flow-reference-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
        # A reference template with a different version would ship mismatched guidance.
        if [[ "$ver" != "$skill_version" ]]; then
            fail "Reference template $f has version '$ver', expected '$skill_version'"
            reference_fail=1
        fi
    done < <(find workflow/skills/reference -type f -name '*.md' -print0)
    # Check the references bundled with individual skills in addition to the shared guides.
    while IFS= read -r -d '' f; do
        ver=$(grep -o 'goat-flow-reference-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
        # A bundled reference with a missing or mismatched version can give a skill instructions from the wrong release.
        if [[ "$ver" != "$skill_version" ]]; then
            fail "Reference template $f has version '$ver', expected '$skill_version'"
            reference_fail=1
        fi
    done < <(find workflow/skills -path '*/references/*.md' -print0)
    # Report canonical reference consistency only when all inspected versions agree.
    if [[ "$reference_fail" -eq 0 ]]; then
        pass "All workflow reference templates at version $skill_version"
    fi

    installed_reference_fail=0
    # Inspect installed shared doctrine and playbook directories separately.
    for installed_dir in .goat-flow/skill-docs .goat-flow/skill-docs/playbooks; do
        # A present reference directory supplies the installed documents to check.
        if [[ -d "$installed_dir" ]]; then
            # Check each installed reference so one stale document cannot hide behind its siblings.
            while IFS= read -r -d '' f; do
                ver=$(grep -o 'goat-flow-reference-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
                # A stale reference version can give the user instructions from another release.
                if [[ "$ver" != "$skill_version" ]]; then
                    fail "Installed shared reference $f has version '$ver', expected '$skill_version'"
                    installed_reference_fail=1
                fi
            done < <(find "$installed_dir" -type f -name '*.md' -print0)
        fi
    done
    # Inspect each installed skill root for bundled reference versions.
    while IFS= read -r dir; do
        # Only a present installed skill root contributes reference-version evidence.
        if [[ -d "$dir" ]]; then
            # Check each bundled reference rather than assuming it matches its parent skill.
            while IFS= read -r -d '' f; do
                ver=$(grep -o 'goat-flow-reference-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
                # A bundled reference from another release is installation drift.
                if [[ "$ver" != "$skill_version" ]]; then
                    fail "Installed skill reference $f has version '$ver', expected '$skill_version'"
                    installed_reference_fail=1
                fi
            done < <(find "$dir" -path '*/references/*.md' -print0)
        fi
    done < <(manifest_eval skill-roots)
    # Report installed reference consistency only after all inspected copies agree.
    if [[ "$installed_reference_fail" -eq 0 ]]; then
        pass "All installed references at version $skill_version"
    fi

    # Check fixture versions here so maintainers can spot stale files before the installer round-trip test copies them to a temporary project.
    # Tests that create deliberately stale versions at runtime leave no files in this directory.
    if [[ -d test/fixtures ]]; then
        fixtures_fail=0
        # Check fixture skill versions so tests exercise the release being validated.
        while IFS= read -r -d '' f; do
            ver=$(grep -o 'goat-flow-skill-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
            # A fixture declaring another skill version would test an outdated contract.
            if [[ -n "$ver" ]] && [[ "$ver" != "$skill_version" ]]; then
                fail "Test fixture $f has version '$ver', expected '$skill_version'"
                fixtures_fail=1
            fi
        done < <(find test/fixtures -name 'SKILL.md' -print0)
        # Check fixture reference versions alongside their skill definitions.
        while IFS= read -r -d '' f; do
            ver=$(grep -o 'goat-flow-reference-version: "[^"]*"' "$f" | grep -o '"[^"]*"' | tr -d '"' || true)
            # An outdated fixture reference cannot prove the current shipped contract.
            if [[ "$ver" != "$skill_version" ]]; then
                fail "Test fixture reference $f has version '$ver', expected '$skill_version'"
                fixtures_fail=1
            fi
        done < <(find test/fixtures -path '*/references/*.md' -print0)
        # Report fixture consistency only after its skills and references agree with this package.
        if [[ "$fixtures_fail" -eq 0 ]]; then
            pass "All test fixture skills and references at version $skill_version"
        fi
    fi
fi

# Derive instruction file list from manifest once, reuse across sections
agent_files=()
# Use manifest-declared instruction files when the registry can be read.
if manifest_agent_lines=$(manifest_eval instruction-files 2>/dev/null); then
    # Collect existing instruction surfaces so later checks cover installed agents only.
    while IFS= read -r af; do
        [[ -f "$af" ]] && agent_files+=("$af")
    done <<< "$manifest_agent_lines"
else
    warn "Could not read agent profiles from workflow/manifest.json - instruction-file checks will be skipped"
fi

# ── Version Consistency ──────────────────────────────────────────────
section "Version Consistency"
# The package manifest supplies the version used to compare managed artifacts.
if [[ -f package.json ]]; then
    pkg_version=$(node -e "console.log(require('./package.json').version)")
    pass "package.json ($pkg_version)"

    # AUDIT_VERSION derives from package.json - no separate version.ts to check

    # .goat-flow/config.yaml version should match package version
    if [[ -f .goat-flow/config.yaml ]]; then
        config_version=$(grep '^version:' .goat-flow/config.yaml | grep -oE '"[^"]+"' | tr -d '"' || true)
        # Compare a declared configuration version instead of inventing an absent value.
        if [[ -n "$config_version" ]]; then
            # A configuration version mismatch signals stale project setup.
            if [[ "$config_version" != "$pkg_version" ]]; then
                fail ".goat-flow/config.yaml version ($config_version) does not match package.json ($pkg_version)"
            else
                pass ".goat-flow/config.yaml version ($config_version)"
            fi
        else
            fail ".goat-flow/config.yaml has no version field"
        fi
    fi

    # Instruction file headers must match package version
    for ifile in "${agent_files[@]}"; do
        header_version=$(head -1 "$ifile" | grep -oE 'v[0-9]+\.[0-9]+(\.[0-9]+)?' | sed 's/^v//' || true)
        # An instruction header from another release is reported as version drift.
        if [[ -n "$header_version" ]] && [[ "$header_version" != "$pkg_version" ]]; then
            fail "$ifile header says v${header_version}, expected v${pkg_version}"
        fi
    done
else
    skip "Version check (missing package.json)"
fi

# ── Skill Static Contracts ───────────────────────────────────────────
section "Skill Static Contracts"
contract_ok=true
bad_goat_critique_patterns=(
    "Exception: on C""odex"
    "C""odex requires ""explicit user ""delegation ""consent"
    "confirm ""delegation ""consent once ""before spawning"
)
goat_critique_files=("workflow/skills/goat-critique/SKILL.md")
# Include every installed agent copy when checking delegated critique requirements.
while IFS= read -r agent_dir; do
    # An agent that was never installed has no local critique workflow to inspect.
    [[ -d "$agent_dir" ]] || continue
    goat_critique_files+=("${agent_dir}/goat-critique/SKILL.md")
done < <(manifest_eval skill-roots)

# Check canonical and installed critique skills for retired routing exceptions.
for f in "${goat_critique_files[@]}"; do
    # Leave missing files to the separate skill parity check.
    [[ -f "$f" ]] || continue
    # Each retired exception must stay absent from the current critique contract.
    for pattern in "${bad_goat_critique_patterns[@]}"; do
        # A retired exception would route the user through an unsupported critique workflow.
        if grep -Fq "$pattern" "$f"; then
            fail "$f contains obsolete goat-critique delegation exception: $pattern"
            contract_ok=false
        fi
    done
done
# The critique routing check passes only when no obsolete exception was found.
if [[ "$contract_ok" == true ]]; then
    pass "goat-critique direct invocation has no obsolete Codex delegation exception"
fi

# Check deployed HTML directly so a developer can find the exact line pointing at the deprecated unscoped npm package.
site_package_commands_ok=true
# Inspect published HTML pages for commands that could invoke the wrong npm package.
for f in docs/site/*.html; do
    # An empty site directory has no published commands to inspect.
    [[ -f "$f" ]] || continue
    unscoped_site_commands=$(grep -nE 'npx[[:space:]]+goat-flow([[:space:]]|$)' "$f" || true)
    # An unscoped package command can send a reader to an unrelated executable.
    if [[ -n "$unscoped_site_commands" ]]; then
        fail "$f contains an unscoped npx goat-flow command"
        printf '%s\n' "$unscoped_site_commands" | details_pipe
        site_package_commands_ok=false
    fi
done
# Report correct site command ownership only after every inspected page agrees.
if [[ "$site_package_commands_ok" == true ]]; then
    pass "Deployed site npx commands name @blundergoat/goat-flow"
fi

# ── Reference Budget Headroom ────────────────────────────────────────
section "Reference Budgets"
budget_headroom_output=$(
    node <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const files = [
  { cap: 1500, paths: [
    "workflow/skills/reference/skill-preamble.md",
    ".goat-flow/skill-docs/skill-preamble.md",
    "workflow/skills/reference/skill-conventions.md",
    ".goat-flow/skill-docs/skill-conventions.md",
  ] },
  { cap: 400, paths: [
    "workflow/skills/playbooks/skill-quality-testing.md",
    ".goat-flow/skill-docs/skill-quality-testing/README.md",
  ] },
  { cap: 3000, paths: [
    ...[
      "ai-image-creation.md",
      "answering-review-comments.md",
      "browser-use.md",
      "changelog.md",
      "code-comments.md",
      "github-bug-issues.md",
      "ticket-notes.md",
      "gruff-code-quality.md",
      "hook-policy-testing.md",
      "manual-test-gif.md",
      "naming-and-placement.md",
      "observability.md",
      "page-capture.md",
      "cypress.md",
      "release-notes.md",
      "semgrep.md",
      "gitleaks.md",
      "security-regression-testing.md",
      "passive-runtime-evidence.md",
      "dependabot.md",
      "vulnerability-report-triage.md",
      "security-incident-handoff.md",
      "actionlint.md",
      "skill-playbook-authoring-sync.md",
      "test-selection.md",
      "agent-instruction-files.md",
      "writing-agent-facing-instructions.md",
      "writing-fidelity-audit.md",
      "writing-sentence-diagnostics.md",
      "writing-structure-diagnostics.md",
      "writing-human-facing-prose.md",
    ].flatMap((name) => [
      `workflow/skills/playbooks/${name}`,
      `.goat-flow/skill-docs/playbooks/${name}`,
    ]),
    ...[
      "tdd-iteration.md",
      "adversarial-framing.md",
      "deployment.md",
    ].flatMap((name) => [
      `workflow/skills/playbooks/skill-quality-testing/${name}`,
      `.goat-flow/skill-docs/skill-quality-testing/${name}`,
    ]),
  ] },
  // Skill bodies use the canonical workflow source alone. `Skill SKILL.md parity` separately proves the four installed mirrors are
  // byte-identical, so listing every mirror here would report one near-cap skill four times.
  { cap: 600, paths: ["workflow/skills/goat/SKILL.md"] },
  { cap: 2500, paths: [
    "goat-clarity",
    "goat-critique",
    "goat-debug",
    "goat-plan",
    "goat-qa",
    "goat-review",
    "goat-security",
  ].map((name) => `workflow/skills/${name}/SKILL.md`) },
];

// Measure the instructions an agent reads after removing the document's opening metadata.
function bodyWordCount(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^---\n[\s\S]*?\n---\n?/, "");
  return text.split(/\s+/).filter(Boolean).length;
}

const near = [];
// Each type of reference has its own word allowance.
for (const tier of files) {
  // Check every file against its own allowance so a short reference cannot hide a longer one.
  for (const file of tier.paths) {
    // A missing file has no text to measure. This check reports only references near their limit.
    if (!fs.existsSync(file)) continue;
    const words = bodyWordCount(file);
    // List references that have used at least 90 percent of their budget so maintainers know where space is tight.
    if (words / tier.cap >= 0.9) {
      near.push({ file, words, cap: tier.cap, ratio: words / tier.cap });
    }
  }
}
near.sort((a, b) => b.ratio - a.ratio || a.file.localeCompare(b.file));
process.stdout.write(
  near.map((entry) => `${entry.file} ${entry.words}/${entry.cap}`).join("; "),
);
NODE
)
# Surface measured budget headroom so the maintainer can see guidance near its cap.
if [[ -n "$budget_headroom_output" ]]; then
    pass "ADR-023 headroom above 90%: $budget_headroom_output"
else
    pass "No ADR-023 reference files above 90% of their tier cap"
fi

# Comparing execution loops and router tables requires at least two installed instruction files.
if [[ ${#agent_files[@]} -ge 2 ]]; then
    section "Cross-Agent Consistency"
    # Normalise the execution instructions for a word-count comparison across agents.
    extract_loop() {
        sed -n '/\*\*READ\*\*\|^##.*READ/,/^## \(Autonomy\|Router\|Hard Rules\|Working Memory\|Definition of Done\)/p' "$1" \
            | tr '[:upper:]' '[:lower:]' | tr -cs '[:alnum:]' ' ' | tr -s ' '
    }
    ref_loop=$(extract_loop "${agent_files[0]}")
    loop_ok=true
    # Compare each agent's execution loop against the first available instruction surface.
    for af in "${agent_files[@]:1}"; do
        other_loop=$(extract_loop "$af")
        # A large length difference can reveal a missing step even when agents use different formatting.
        ref_words=$(echo "$ref_loop" | wc -w)
        other_words=$(echo "$other_loop" | wc -w)
        # An absent execution loop cannot establish instruction consistency.
        if [[ "$ref_words" -eq 0 ]] || [[ "$other_words" -eq 0 ]]; then
            fail "Execution loop missing in $af - copy from ${agent_files[0]}"
            loop_ok=false
        else
            diff_pct=$(( (ref_words - other_words) * 100 / ref_words ))
            abs_diff=${diff_pct#-}
            # Flag a difference over 40% so a maintainer can check whether the two agents still follow the same workflow.
            if [[ "$abs_diff" -gt 40 ]]; then
                fail "Execution loop in $af diverges from ${agent_files[0]} (${abs_diff}% word count difference)"
                loop_ok=false
            fi
        fi
    done
    # Report execution-loop consistency only after every inspected surface passes.
    if $loop_ok; then
        pass "Execution loops consistent across ${#agent_files[@]} agent files"
    fi

    # Router Table path parity (path-based, not label-based - labels drift across agents but .goat-flow/ paths are consistent)
    router_parity_output=$(
        node - "${agent_files[@]}" <<'NODE'
const fs = require("node:fs");
const files = process.argv.slice(2);

// Read shared resource paths from one agent's Router Table for comparison with its peers.
function extractRouterPaths(filepath) {
    const lines = fs.readFileSync(filepath, "utf8").split(/\r?\n/);
    let inSection = false;
    const paths = new Set();
    // Track section boundaries so paths from unrelated examples stay out of the comparison.
    for (const line of lines) {
        // Start at the routing heading where the agent looks up project resources.
        if (/^##\s+Router\s+Table/i.test(line)) { inSection = true; continue; }
        // The next section ends the list of resources this table promises.
        if (inSection && /^##\s/.test(line)) break;
        // Ignore links that appear before the Router Table.
        if (!inSection) continue;
        // One table row can name several files or folders that peers also need to find.
        for (const m of line.matchAll(/`([^`]+)`/g)) {
            const raw = m[1];
            const wasDir = raw.endsWith("/");
            const p = raw.replace(/\/+$/, "");
            // Agent-specific configuration folders can legitimately differ between instruction files.
            if (/^\.(claude|github|agents|codex)\//.test(p)) continue;
            // Keep file and folder references while ignoring code labels that do not direct the reader to a resource.
            if (p.includes("/") || p.endsWith(".md") || p.endsWith(".yaml") || wasDir) paths.add(p);
        }
    }
    return paths;
}

// With fewer than three instruction files, report the limited comparison without warning about a missing majority path.
if (files.length < 3) {
    console.log("PASS\tRouter Table parity: " + files.length + " files present, requires 3+ (noted)");
    process.exit(0);
}

const filePaths = new Map();
// Keep each file's list separate so a warning can tell the maintainer which agent lacks a route.
for (const f of files) filePaths.set(f, extractRouterPaths(f));

// A route covers a resource when it names the file itself or a folder containing it.
function hasCoverage(pathSet, target) {
    // An exact reference already gives the agent a direct route to the resource.
    if (pathSet.has(target)) return true;
    // Parent-directory coverage: .goat-flow/skill-docs/ covers
    // .goat-flow/skill-docs/README.md
    for (const p of pathSet) {
        // A slash boundary keeps a similarly named folder from counting as a route to this file.
        if (target.startsWith(p + "/")) return true;
    }
    return false;
}

const allPaths = new Set();
// Compare every distinct path once, even when several agents list it.
for (const paths of filePaths.values()) for (const p of paths) allPaths.add(p);

const total = files.length;
const majority = Math.ceil(total / 2);
let ok = true;

// Use a stable path order so maintainers can compare warnings across runs.
for (const p of [...allPaths].sort()) {
    const presentIn = files.filter((f) => hasCoverage(filePaths.get(f), p));
    // Flag a gap only when at least half the files cover the resource and another file omits it.
    if (presentIn.length >= majority && presentIn.length < total) {
        const missing = files.filter((f) => !hasCoverage(filePaths.get(f), p));
        // Report each missing route against the file its maintainer needs to change.
        for (const m of missing) {
            // Skip self-reference warnings (CLAUDE.md doesn't list itself
            // in its own Peer instructions row)
            const basename = require("node:path").basename(m);
            // An instruction file need not list itself among its peers.
            if (p === basename || p.endsWith("/" + basename)) continue;
            console.log("WARN\tRouter Table path '" + p + "' present in " + presentIn.length + "/" + total + " but missing from " + m);
            ok = false;
        }
    }
}
// Report parity only if no shared path needs attention.
if (ok) console.log("PASS\tRouter Table path parity across " + total + " agent files");
NODE
    )
    # Render each instruction-safety diagnostic without losing its assigned status.
    while IFS=$'\t' read -r status message; do
        # Ignore a blank response so the report does not gain a spurious check.
        [[ -z "${status:-}" ]] && continue
        case "$status" in
            PASS) pass "$message" ;;
            WARN) warn "$message" ;;
            FAIL) fail "$message" ;;
        esac
    done <<< "$router_parity_output"
fi

# ── Instruction Parity Contract ──────────────────────────────────────
section "Instruction Parity Contract"
# Run the repository-owned instruction parity checker when available.
if [[ -f scripts/check-instruction-parity.mjs ]]; then
    parity_output=$(node scripts/check-instruction-parity.mjs 2>&1) && parity_exit=0 || parity_exit=$?
    # A successful parity process supplies the passing verdict shown in the report.
    if [[ "$parity_exit" -eq 0 ]]; then
        pass "$parity_output"
    else
        fail "Instruction parity check failed (exit $parity_exit)"
        echo "$parity_output" | head -12 | details_pipe
    fi
else
    skip "Instruction parity check (scripts/check-instruction-parity.mjs missing)"
fi

# ── Instruction File Quality ────────────────────────────────────────
section "Instruction File Quality"

# Use the manifest's line budgets for agent instructions.
# String() is load-bearing because FORCE_COLOR can add ANSI codes to numbers and silently prevent Bash from comparing the counts.
line_target=$(node -e "console.log(String(require('./workflow/manifest.json').instruction_file.line_target))" 2>/dev/null || echo "125")
line_limit=$(node -e "console.log(String(require('./workflow/manifest.json').instruction_file.line_limit))" 2>/dev/null || echo "150")

# Measure each installed instruction file against the configured context budget.
for ifile in "${agent_files[@]}"; do
    count=$(wc -l < "$ifile")
    # Exceeding the hard instruction limit fails preflight because loaded guidance is too large.
    if [[ "$count" -gt "$line_limit" ]]; then
        fail "$ifile exceeds line limit ($count lines, limit $line_limit)"
    # Exceeding the target stays visible as a warning below the hard limit.
    elif [[ "$count" -gt "$line_target" ]]; then
        warn "$ifile exceeds line target ($count lines, target $line_target)"
    else
        pass "$ifile ($count lines, target $line_target)"
    fi
done

# Encyclopedia guard (advisory - downstream projects may have edge cases)
encyclopedia_patterns="database schema|api reference|endpoint list|table definition|historical background|architecture history|full project overview"
enc_ok=true
# Inspect instruction surfaces for content that belongs in an on-demand reference.
for ifile in "${agent_files[@]}"; do
    # Only existing instruction files can supply content for this scan.
    if [[ -f "$ifile" ]]; then
        enc_hits=$(grep -inE "$encyclopedia_patterns" "$ifile" || true)
        # Detected reference-style content is a context-cost warning for the maintainer to review.
        if [[ -n "$enc_hits" ]]; then
            # Show detected passages separately so the maintainer can locate excess instruction content.
            while IFS= read -r hit; do
                warn "Encyclopedia content in $ifile: $(echo "$hit" | head -c 120)"
                enc_ok=false
            done <<< "$enc_hits"
        fi
    fi
done
# Report a clean content scan only when no encyclopedia-style passages were found.
if $enc_ok; then
    pass "No encyclopedia content in instruction files"
fi


return 0
}

# Build the CLI for dependent jobs and report the results of type checks, lint, unused-code analysis and formatting.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_typescript() {
# A TypeScript project needs a compiled CLI before dependent checks can use its output.
if [[ -f tsconfig.json ]]; then
    section "TypeScript"

    # Match the CLI permission step in npm run build before releasing build-dependent checks.
    if npx tsc 2>/dev/null && { [[ ! -f dist/cli/cli.js ]] || chmod +x dist/cli/cli.js; }; then
        pass "Typecheck + build (dist/ produced)"
    else
        fail "Typecheck/build - run npx tsc for details"
    fi

    # The compiler has finished. Dependent jobs can start while lint runs, and any build failure remains in this worker's report.
    : > "$PREFLIGHT_BUILD_READY"

    # Dashboard TypeScript (excluded from main tsconfig.json)
    if [[ -f tsconfig.dashboard.json ]]; then
        # The separate dashboard compiler must pass before its source is considered type-safe.
        if npx tsc -p tsconfig.dashboard.json --noEmit 2>/dev/null; then
            pass "Dashboard typecheck (tsconfig.dashboard.json)"
        else
            fail "Dashboard typecheck failed - run npx tsc -p tsconfig.dashboard.json --noEmit for details"
        fi
    fi

    # Typed hooks are checked without producing dist/hooks.
    if [[ -f tsconfig.hooks.json ]]; then
        # A hook can typecheck while its installed JavaScript is stale, so verify the generated copies as well.
        if node scripts/generate-hook-runtime.mjs --check >/dev/null 2>&1 && npx tsc -p tsconfig.hooks.json --noEmit 2>/dev/null; then
            pass "Hooks generation + typecheck (tsconfig.hooks.json)"
        else
            fail "Hooks generation/typecheck failed - run npm run typecheck:hooks for details"
        fi
    fi

    # Without npx or a project configuration, record ESLint as skipped.
    if command -v npx >/dev/null 2>&1 && [[ -f eslint.config.mjs ]]; then
        lint_targets=(src/cli src/dashboard src/hooks)
        lint_output=$(npx eslint "${lint_targets[@]}" 2>&1) && lint_exit=0 || lint_exit=$?
        # Count only diagnostic rows, not ESLint's summary/fixability footer.
        lint_errors=$(echo "$lint_output" | grep -Ec '^[[:space:]]*[0-9]+:[0-9]+[[:space:]]+error[[:space:]]' || true)
        lint_warnings=$(echo "$lint_output" | grep -Ec '^[[:space:]]*[0-9]+:[0-9]+[[:space:]]+warning[[:space:]]' || true)
        # A zero lint exit permits a clean or warning-only verdict from the captured diagnostic rows.
        if [[ "$lint_exit" -eq 0 ]]; then
            # Warning-only lint remains successful while exposing maintenance work to the developer.
            if [[ "$lint_warnings" -gt 0 ]]; then
                warn "ESLint (0 errors, $lint_warnings warnings) - run npx eslint ${lint_targets[*]}"
                echo "$lint_output" | sed -n '1,20p' | details_pipe
                # Count every warning once after the first row has already incremented the total.
                if [[ "$lint_warnings" -gt 1 ]]; then
                    warnings=$((warnings + lint_warnings - 1))
                fi
            else
                pass "ESLint (0 warnings)"
            fi
        # Ordinary lint errors fail preflight and retain their diagnostics for repair.
        elif [[ "$lint_errors" -gt 0 ]]; then
            fail "ESLint ($lint_errors errors, $lint_warnings warnings) - run npx eslint ${lint_targets[*]}"
            echo "$lint_output" | sed -n '1,20p' | details_pipe
        else
            fail "ESLint execution failed (exit $lint_exit) - run npx eslint ${lint_targets[*]}"
            echo "$lint_output" | sed -n '1,20p' | details_pipe
        fi
    else
        skip "ESLint (not configured)"
    fi

    # The project graph exceeds Node 20's default 4 GiB heap when large scratch directories are present.
    #
    # --no-gitignore keeps Knip from walking the entire checkout for nested ignore files. Knip's report filters cannot prevent this traversal.
    # If Knip is absent, the report marks unused-code analysis as skipped.
    if command -v npx >/dev/null 2>&1 && npx knip --version >/dev/null 2>&1; then
        knip_command=(
            node
            --max-old-space-size=5120
            node_modules/knip/bin/knip.js
            --no-progress
            --no-gitignore
        )
        knip_output=$("${knip_command[@]}" 2>&1) && knip_exit=0 || knip_exit=$?
        # On failure, show the command with the same heap limit so the developer can reproduce this check.
        if [[ "$knip_exit" -eq 0 ]]; then
            pass "Knip (no unused exports or deps)"
        else
            unused_count=$(echo "$knip_output" | grep -c '^[A-Za-z].*  ' || echo "?")
            fail "Knip: $unused_count unused exports/types - run ${knip_command[*]} for details"
        fi
    else
        skip "Knip (not installed)"
    fi

    # Skip the format check when the project's local Prettier is unavailable.
    if command -v npx >/dev/null 2>&1 && [[ -f node_modules/.bin/prettier ]]; then
        prettier_output=$(bash scripts/prettier-check.sh 2>&1) && prettier_exit=0 || prettier_exit=$?
        # Include formatter diagnostics on failure so the developer can see which files to inspect.
        if [[ "$prettier_exit" -eq 0 ]]; then
            pass "Prettier (all formatted)"
        else
            fail "Prettier check failed (exit $prettier_exit) - run bash scripts/prettier-check.sh for details"
            printf '%s\n' "$prettier_output" | sed -n '1,20p' | details_pipe
        fi
    else
        skip "Prettier (not installed)"
    fi

    # Explicit any types in the CLI warrant a note without failing the build.
    any_hits=$(grep -rn ': any\b' src/cli/ --include='*.ts' || true)
    # An empty search leaves the warning count unchanged.
    [[ -n "$any_hits" ]] && note "Explicit 'any' types ($(echo "$any_hits" | wc -l) hits)"

fi


# Release waiting jobs even in a checkout without a TypeScript configuration.
: > "$PREFLIGHT_BUILD_READY"

return 0
}

# Run the selected test suite and distinguish failed assertions, cancelled tests and problems starting or finishing the runner.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_tests() {
# A project with a test script runs it here unless the caller assigned tests to a separate job.
if [[ "$skip_tests" -ne 1 ]] && [[ -f package.json ]] && grep -q '"test"' package.json; then
    section "Tests"
    test_reports_coverage=false
    coverage_output=""
    # Use the project's dedicated preflight selection first.
    if grep -q '"test:preflight"' package.json; then
        test_command=(npm run test:preflight)
        test_label="Preflight suite"
    # Without a dedicated preflight command, prefer the fast suite to keep local checks short.
    elif grep -q '"test:fast"' package.json; then
        test_command=(npm run test:fast)
        test_label="Fast suite"
    # A project with only a coverage suite can still use it as its declared test gate.
    elif grep -q '"test:coverage"' package.json; then
        test_command=(npm run test:coverage)
        test_label="Tests + coverage"
        test_reports_coverage=true
    else
        test_command=(npm test)
        test_label="All"
    fi
    test_output=""
    test_exit=1
    test_timeout_seconds="${GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS:-600}"
    # An invalid timeout triggers a warning and restores the ten-minute default. Zero lets the suite run without a deadline.
    if [[ "$test_timeout_seconds" =~ ^[0-9]+$ ]]; then
        :
    else
        warn "Invalid GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS=$test_timeout_seconds; using 600"
        test_timeout_seconds=600
    fi
    run_command_capture_with_timeout \
        test_output test_exit "$test_timeout_seconds" "Tests" "${test_command[@]}"

    # Sum top-level TAP totals only. Missing fields stay unknown so an empty run cannot earn a pass.
    read -r test_count pass_count fail_count cancelled_count < <(
        awk '
            # Return a question mark for a missing TAP count so an unreported result stays distinct from zero.
            function total(key) { return key in counts ? counts[key] : "?" }
            /^# (tests|pass|fail|cancelled) [0-9]+[[:space:]]*$/ { counts[$2] += $3 }
            END { print total("tests"), total("pass"), total("fail"), total("cancelled") }
        ' <<< "$test_output"
    )
    cancellation_detail=""
    # For example, a dashboard setup failure can cancel every test while the assertion failure count stays at zero.
    if [[ "$cancelled_count" =~ ^[1-9][0-9]*$ ]]; then
        cancellation_detail=", $cancelled_count cancelled"
    fi

    # A timeout leaves the run incomplete even if all results printed so far were successful.
    if [[ "$test_exit" -eq 124 ]]; then
        fail "$test_label timed out after ${test_timeout_seconds}s"
        printf '%s\n' "$test_output" | tail -20 | details_pipe || true
    # A test command that could not start fails separately from a failing assertion.
    elif [[ "$test_exit" -eq 127 ]] && [[ "$test_output" == *"[preflight] command failed to start:"* ]]; then
        fail "$test_label unavailable: command failed to start"
        printf '%s\n' "$test_output" | tail -20 | details_pipe || true
    # A successful wrapper cannot override failures or cancellations in the runner's totals.
    elif [[ "$test_exit" -eq 0 && ! "$fail_count" =~ ^[1-9] && -z "$cancellation_detail" ]]; then
        # Require a nonempty run and known pass and failure counts. Missing totals leave a warning for the developer.
        if [[ "$test_count" =~ ^[1-9][0-9]*$ && "$pass_count" != "?" && "$fail_count" == "0" ]]; then
            pass "$test_label passing ($pass_count/$test_count)"
            coverage_output="$test_output"
        else
            warn "No tests found ($pass_count/$test_count) - test suite needs rebuilding"
        fi
    # The runner can still fail after reporting zero assertion failures.
    elif [[ "$fail_count" == "0" && -z "$cancellation_detail" && "$test_count" =~ ^[1-9][0-9]*$ ]]; then
        # When coverage was requested, tell the developer if producing the report caused the failed run.
        if [[ "$test_reports_coverage" == true && "$test_output" == *"Warning: Could not report code coverage."* ]]; then
            fail "Coverage reporting failed (exit $test_exit; tests reported $fail_count/$test_count failures)"
        else
            fail "Test runner failed (exit $test_exit; tests reported $fail_count/$test_count failures)"
        fi
        printf '%s\n' "$test_output" | tail -20 | details_pipe || true
    else
        fail "Tests failed ($fail_count/$test_count failures$cancellation_detail)"
        # A startup failure or a different reporter may have no TAP failure record. Show the command's last lines instead.
        if ! grep -qE '^[[:space:]]*not ok [0-9]' <<< "$test_output"; then
            printf '%s\n' "$test_output" | tail -30 | cut -c1-200 | details_pipe || true
        fi
        # Show up to five failing test names and the first useful diagnostic. Skip children cancelled by a failed setup hook to find the cause.
        # Omit the stack and limit lines and bytes so a large assertion cannot bury the rest of the report.
        LC_ALL=C awk -v max_lines=30 -v max_bytes=200 '
            /^[ \t]*not ok [0-9]/ {
                # List at most five failures to leave room for the first useful explanation.
                if (names < 5) name[names++] = $0
                # Once a failure is selected, later failures cannot replace its diagnostic.
                if (!first_failure_found) { first_failure_found = 1; awaiting_block = 1 }
                next
            }
            awaiting_block {
                awaiting_block = 0
                # Only a TAP diagnostic block belongs to this failure. Ordinary output must stay out of the report.
                if ($0 ~ /^[ \t]*---$/) { indent = index($0, "-") - 1; in_block = 1 }
                next
            }
            in_block {
                text = substr($0, indent + 1)
                # A failed setup hook follows its cancelled children. Keep looking for the cause.
                if (text ~ /^failureType: .cancelledByParent./) {
                    first_failure_found = in_block = blocks = 0
                    next
                }
                # Stop before the stack trace so a long call chain cannot crowd out the assertion.
                if (text ~ /^(\.\.\.|stack:)/) { in_block = 0; next }
                block[blocks++] = text
            }
            END {
                # Show the failing test names first so a developer knows which cases to rerun.
                for (i = 0; i < names && shown < max_lines; i++) { print substr(name[i], 1, max_bytes); shown++ }
                # Use the remaining space for the first failure and cap each line to keep the report readable.
                for (i = 0; i < blocks && shown < max_lines; i++) { print substr(block[i], 1, max_bytes); shown++ }
            }
        ' <<< "$test_output" | details_pipe || true
    fi

    # Show coverage only when the selected command promised it and returned output.
    if [[ "$test_reports_coverage" == true && -n "$coverage_output" ]]; then
        # A completed coverage marker is required before reading aggregate percentages.
        if printf '%s\n' "$coverage_output" | grep -Fq '# end of coverage report'; then
            coverage_line=$(printf '%s\n' "$coverage_output" | grep -E '^# all files[[:space:]]*\|' | tail -1 || true)
            # An aggregate coverage row supplies the three percentages shown to the maintainer.
            if [[ -n "$coverage_line" ]]; then
                line_coverage=$(printf '%s\n' "$coverage_line" | awk -F'|' '{ gsub(/^[ \t]+|[ \t]+$/, "", $2); print $2 }')
                branch_coverage=$(printf '%s\n' "$coverage_line" | awk -F'|' '{ gsub(/^[ \t]+|[ \t]+$/, "", $3); print $3 }')
                function_coverage=$(printf '%s\n' "$coverage_line" | awk -F'|' '{ gsub(/^[ \t]+|[ \t]+$/, "", $4); print $4 }')
                # Only a complete set of coverage values can produce the visible summary.
                if [[ -n "$line_coverage" && -n "$branch_coverage" && -n "$function_coverage" ]]; then
                    pass "Coverage (line: ${line_coverage}% / branch: ${branch_coverage}% / function: ${function_coverage}%) [fast suite only]"
                else
                    note "Coverage summary unavailable (malformed # all files line)"
                fi
            else
                note "Coverage summary unavailable (missing # all files line)"
            fi
        else
            note "Coverage summary unavailable (missing # end of coverage report)"
        fi
    fi
fi

# A caller that runs the suite in a separate job records the skip instead of running it twice.
if [[ "$skip_tests" -eq 1 ]] && [[ -f package.json ]] && grep -q '"test"' package.json; then
    section "Tests"
    skip "Package tests skipped by --skip-tests"
fi


return 0
}

# ── Dependency Audit ─────────────────────────────────────────────────

# Run npm audit within the configured timeout and surface its advisory summary or the reason the check could not finish.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_dependency() {
# A project with a package manifest can check its dependencies for published advisories.
if [[ -f package.json ]]; then
    section "Dependency Audit"
    audit_output=""
    audit_exit=1
    audit_timeout_seconds="${GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS:-120}"
    # An invalid timeout restores the two-minute default with a warning. Zero disables this deadline.
    if [[ "$audit_timeout_seconds" =~ ^[0-9]+$ ]]; then
        :
    else
        warn "Invalid GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS=$audit_timeout_seconds; using 120"
        audit_timeout_seconds=120
    fi
    run_command_capture_with_timeout \
        audit_output audit_exit "$audit_timeout_seconds" "Dependency Audit" npm audit
    # A successful dependency audit reports that this run found no vulnerabilities.
    if [[ "$audit_exit" -eq 0 ]]; then
        pass "npm audit (0 vulnerabilities)"
    # A dependency audit timeout leaves security checking incomplete and fails preflight.
    elif [[ "$audit_exit" -eq 124 ]]; then
        fail "npm audit timed out after ${audit_timeout_seconds}s"
        printf '%s\n' "$audit_output" | tail -20 | details_pipe || true
    # An audit that could not start is an unavailable check, not a clean result.
    elif [[ "$audit_exit" -eq 127 ]] && [[ "$audit_output" == *"[preflight] command failed to start:"* ]]; then
        fail "npm audit unavailable: command failed to start"
        printf '%s\n' "$audit_output" | tail -20 | details_pipe || true
    else
        vuln_summary=$(printf '%s\n' "$audit_output" | grep -E '^[0-9]+ vulnerabilities? ' | tail -1 || true)
        # An available vulnerability summary explains why the dependency audit failed.
        if [[ -n "$vuln_summary" ]]; then
            fail "npm audit failed - $vuln_summary"
        else
            fail "npm audit failed (exit $audit_exit)"
        fi
        printf '%s\n' "$audit_output" | sed -n '1,20p' | details_pipe
    fi
fi

# ── Browser Tool Pins ────────────────────────────────────────────────

# No manifest tool reads the pins in browser_tools.py, so compare them with PyPI. A known security advisory warns at once.
# A newer release warns after 3 days (patch) or 7 days (minor or major). An unreachable index skips the check because pins
# that are behind never block a merge.
if [[ -f scripts/browser_tools.py ]] && [[ -f scripts/check-browser-pins.mjs ]]; then
    section "Browser Tool Pins"
    pins_output=""
    pins_exit=1
    pins_rows=0
    run_command_capture_with_timeout \
        pins_output pins_exit 30 "Browser Tool Pins" node scripts/check-browser-pins.mjs
    while IFS=$'\t' read -r pins_verdict pins_message; do
        case "$pins_verdict" in
            # A current pin, or a newer release still inside its wait, passes.
            PASS) pass "$pins_message" ;;
            # A known advisory, or a newer release past its wait, shows the bump steps.
            WARN) warn "$pins_message" ;;
            # An unreachable index leaves that pin unchecked.
            SKIP) skip "$pins_message" ;;
            # An unreadable PINS line means the check itself is broken.
            FAIL) fail "$pins_message" ;;
            # Output that is not a verdict row is diagnostic text from the command runner.
            *) continue ;;
        esac
        pins_rows=$((pins_rows + 1))
    done <<< "$pins_output"
    # A timeout produces no rows and is treated like an unreachable index.
    if [[ "$pins_rows" -eq 0 ]] && [[ "$pins_exit" -eq 124 ]]; then
        skip "PyPI check timed out after 30s; browser pins not checked"
    # Any other run without verdict rows means the checker crashed before it could report.
    elif [[ "$pins_rows" -eq 0 ]]; then
        fail "Browser pin check failed (exit $pins_exit)"
        printf '%s\n' "$pins_output" | tail -20 | details_pipe || true
    fi
fi


return 0
}

# Flag retired project conventions and compare Gruff warnings with the list maintainers reviewed.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_gruff() {
# ── Removed Patterns (ADR Enforcement) ───────────────────────────────
section "ADR Enforcement"
removed_patterns=(
    "APP.*LIBRARY.*SCRIPT COLLECTION"
    "confusion.log\.md"
    "ProjectShape"
    "detectShape"
    "--shape"
)
adr_clean=true
# Check retired patterns so removed contracts do not remain in shipped guidance or code.
for pattern in "${removed_patterns[@]}"; do
    hits=$(grep -rn -e "$pattern" workflow/ src/ test/ docs/ .github/ --include='*.md' --include='*.ts' --include='*.yml' 2>/dev/null \
        | grep -v 'CHANGELOG\|TODO_\|ADR-\|design-rationale\|footguns.*RESOLVED\|decisions/\|preflight-checks' || true)
    # A surviving retired pattern gives the maintainer concrete locations to repair.
    if [[ -n "$hits" ]]; then
        fail "Removed pattern '$pattern' still found"
        echo "$hits" | head -3 | details_pipe
        adr_clean=false
    fi
done
$adr_clean && pass "No removed patterns found"

# A project with Gruff configured must keep its rules enabled. A line setting `enabled: false` fails preflight.
if [[ -f .gruff-ts.yaml ]]; then
    section "Gruff Policy"
    disabled_lines=$(grep -nE '^[[:space:]]*enabled:[[:space:]]*false' .gruff-ts.yaml || true)
    # Check the explicit disable switch separately from the warnings produced by enabled rules.
    if [[ -z "$disabled_lines" ]]; then
        pass "No gruff-ts rules disabled (satisfy or tune)"
    else
        fail "gruff-ts rule(s) disabled in .gruff-ts.yaml - satisfy or tune, never silence"
        printf '%s\n' "$disabled_lines" | head -5 | details_pipe
    fi

    # Compare each warning's stableIdentity and repeat count with the reviewed list. Keep unchanged warnings visible in the report.
    # New, duplicated or worse warnings, stale accepted debt, reduced coverage and analyzer errors all fail this check.
    if [[ -f scripts/check-gruff-warning-ratchet.mjs ]]; then
        ratchet_output=$(node scripts/check-gruff-warning-ratchet.mjs 2>&1) && ratchet_exit=0 || ratchet_exit=$?
        # Show the comparison summary so maintainers can see which accepted warnings remain.
        if [[ "$ratchet_exit" -eq 0 ]]; then
            pass "Gruff warning ratchet: accepted debt unchanged or reduced"
            printf '%s\n' "$ratchet_output" | tail -3 | details_pipe
        # Analyzer startup failure cannot establish whether warning debt changed.
        elif [[ "$ratchet_exit" -eq 2 ]]; then
            fail "Gruff warning ratchet unavailable: analyzer could not run"
            printf '%s\n' "$ratchet_output" | head -20 | details_pipe
        else
            fail "Gruff warning ratchet failed (exit $ratchet_exit)"
            printf '%s\n' "$ratchet_output" | head -20 | details_pipe
        fi
    else
        fail "Gruff warning ratchet script missing (scripts/check-gruff-warning-ratchet.mjs)"
    fi
else
    skip "Gruff Policy (.gruff-ts.yaml not found)"
fi


return 0
}

# Run the project audit against this checkout and include the first diagnostics if it fails.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_audit() {
# Without a compiled CLI, preflight reports a skip for this checkout.
if [[ -f dist/cli/cli.js ]]; then
    section "GOAT Flow Audit"
    audit_output=$(node dist/cli/cli.js audit . --format text 2>&1) && audit_exit=0 || audit_exit=$?
    # Only a successful deterministic project audit earns a passing preflight row.
    if [[ "$audit_exit" -eq 0 ]]; then
        pass "Audit passes"
    else
        fail "goat-flow audit failed (exit $audit_exit)"
        echo "$audit_output" | head -5 | details_pipe
    fi
else
    skip "GOAT Flow Audit (dist/cli/cli.js not built)"
fi


return 0
}

# ── Learning-Loop Schema ──────────────────────────────────────────────

# Report schema errors and warning counts from the footgun and lesson files.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_memory() {
# Use the built stats command to validate the learning loop. A missing build leaves the schema check unverified.
if [[ -f dist/cli/cli.js ]]; then
    section "Learning-Loop Schema"
    stats_output=$(node dist/cli/cli.js stats . --check --format text 2>&1) && stats_exit=0 || stats_exit=$?
    # A successful memory check still needs its warning summary preserved.
    if [[ "$stats_exit" -eq 0 ]]; then
        stats_summary=${stats_output%%$'\n'*}
        # A warning count in the first line means maintainers also need the detailed entries below it.
        if [[ "$stats_summary" =~ ^stats\ --check:\ PASS\ \(([0-9]+)\ warnings?\)$ ]]; then
            stats_warning_count="${BASH_REMATCH[1]}"
            stats_warning_label="warning"
            [[ "$stats_warning_count" -ne 1 ]] && stats_warning_label="warnings"
            warn "Footgun/lesson schema passes (${stats_warning_count} ${stats_warning_label})"
            printf '%s\n' "$stats_output" | sed -n '2,11p' | details_pipe
            # Count every memory warning once after recording the first visible warning row.
            if [[ "$stats_warning_count" -gt 1 ]]; then
                warnings=$((warnings + stats_warning_count - 1))
            fi
        # Recognise the clean summary exactly. Unexpected output can hide a warning even when stats exits successfully.
        elif [[ "$stats_summary" == "stats --check: PASS" ]]; then
            pass "Footgun/lesson schema passes"
        else
            fail "stats --check returned an unrecognized passing result"
            printf '%s\n' "$stats_output" | head -10 | details_pipe
        fi
    else
        fail "Footgun/lesson schema violations (exit $stats_exit)"
        printf '%s\n' "$stats_output" | head -10 | details_pipe
    fi
else
    skip "Learning-Loop Schema (dist/cli/cli.js not built)"
fi


return 0
}

# ── Content Drift ────────────────────────────────────────────────────

# Check the documentation users follow and include a short list of issues that block preflight.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_content() {
# Use the built CLI to find stale guidance in the code map, dashboard guides and playbooks. A missing CLI leaves this check skipped.
if [[ -f dist/cli/cli.js ]]; then
    section "Content Drift"
    content_output=$(node dist/cli/cli.js audit . --check-content --format text 2>&1) && content_exit=0 || content_exit=$?
    # An audit warning blocks preflight here. Informational notices alone leave the check green.
    if [[ "$content_exit" -eq 0 ]]; then
        # Count the notices so developers know there is more to read in the full audit output.
        info_count=$(printf '%s\n' "$content_output" | grep -cE '^\s*\[?(33mINFO|INFO)' || true)
        # Keep informational findings visible without promoting them to lint failures.
        if [[ "${info_count:-0}" -gt 0 ]]; then
            pass "Cold-path content lint clean (${info_count} info)"
        else
            pass "Cold-path content lint clean"
        fi
    else
        fail "audit --check-content reported drift (exit $content_exit)"
        printf '%s\n' "$content_output" | grep -E 'WARN|FAIL|\[non-actionable-remember\]|drift' | head -8 | details_pipe
    fi
else
    skip "Content Drift (dist/cli/cli.js not built)"
fi


return 0
}

# Compare only direct server entries. A wildcard row can document several route modules.
# shellcheck disable=SC2329 # -- Invoked by check_drift in the generated worker.
check_server_code_map() {
    local rows row listed actual
    # An unreadable or empty server list leaves maintainers without a usable inventory, so stop this comparison.
    if ! rows=$(awk '
        /^## / { cli = ($2 == "src/cli/") }
        cli && /^(├──|└──) server\/[[:space:]]/ { server = 1; next }
        server && /^(│   |    )(├──|└──) / {
            sub(/^(│   |    )(├──|└──) /, "")
            sub(/[[:space:]]+=[[:space:]].*$/, "")
            print
            next
        }
        server { exit }
    ' .goat-flow/code-map.md) || [[ -z "$rows" ]]; then
        fail "code-map.md has no readable src/cli/server/ inventory"
        return
    fi

    # Expand each wildcard against the server directory. Literal rows stay in the list so a removed file remains visible.
    listed=$(while IFS= read -r row; do
        case "$row" in
            *'*'*) find src/cli/server -maxdepth 1 -type f -name "$row" -printf '%f\n' ;;
            *) printf '%s\n' "$row" ;;
        esac
    done <<< "$rows" | sort -u)
    actual=$(find src/cli/server -maxdepth 1 -type f -name '*.ts' -printf '%f\n' | sort -u)

    # If the two lists differ, show both undocumented files and entries that no longer have a file.
    if [[ "$listed" == "$actual" ]]; then
        pass "code-map.md src/cli/server/ inventory matches filesystem"
    else
        fail "code-map.md src/cli/server/ inventory drifts from filesystem"
        comm -23 <(printf '%s' "$actual") <(printf '%s' "$listed") | sed 's|^|Missing code-map row: src/cli/server/|' | details_pipe
        comm -13 <(printf '%s' "$actual") <(printf '%s' "$listed") | sed 's|^|Code-map row has no file: src/cli/server/|' | details_pipe
    fi
}

# Check that the setup guides, code map and dashboard describe the commands, files and checks this build provides.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_drift() {
# ── Doc/Code Drift ───────────────────────────────────────────────────
section "Doc/Code Drift"
# Only the compiled registry can confirm which checks are present in this build.
if [[ -f dist/cli/audit/check-goat-flow.js ]]; then

    # Compare the totals in the architecture guide with the compiled registries. Ignore any extra Node diagnostics when reading the numbers.
    build_count=$(node --input-type=module -e "const s=await import('./dist/cli/audit/check-goat-flow.js');const a=await import('./dist/cli/audit/check-agent-setup.js');console.log(s.SETUP_CHECKS.length+a.AGENT_CHECKS.length)" 2>/dev/null | grep -oE '^[0-9]+$' | tail -1 || echo "")
    quality_count=$(node --input-type=module -e "const q=await import('./dist/cli/audit/harness/index.js');console.log(q.HARNESS_CHECKS.length)" 2>/dev/null | grep -oE '^[0-9]+$' | tail -1 || echo "")

    setup_count=""
    # Compare documented counts only when the architecture and measured totals are available.
    if [[ -f .goat-flow/architecture.md ]] && [[ -n "$build_count" ]] && [[ -n "$quality_count" ]]; then
        # The architecture must describe check totals produced by the live registry.
        if grep -Fq "${build_count} build" .goat-flow/architecture.md && grep -Fq "${quality_count} AI harness" .goat-flow/architecture.md; then
            pass "Architecture doc counts match code (build: ${build_count}, AI harness: ${quality_count})"
        else
            fail "Architecture doc check counts mismatch - expected ${build_count} build + ${quality_count} AI harness in .goat-flow/architecture.md"
        fi
        # B.8a2: Sub-breakdown validation (setup + agent)
        setup_count=$(node --input-type=module -e "const s=await import('./dist/cli/audit/check-goat-flow.js');console.log(s.SETUP_CHECKS.length)" 2>/dev/null | grep -oE '^[0-9]+$' | tail -1 || echo "")
        agent_count=$(node --input-type=module -e "const a=await import('./dist/cli/audit/check-agent-setup.js');console.log(a.AGENT_CHECKS.length)" 2>/dev/null | grep -oE '^[0-9]+$' | tail -1 || echo "")
        # Available setup and agent subtotals allow validation of the documented breakdown.
        if [[ -n "$setup_count" ]] && [[ -n "$agent_count" ]]; then
            # Documented subtotals must agree with the current registry before the breakdown passes.
            if grep -Fq "${setup_count} setup" .goat-flow/architecture.md && grep -Fq "${agent_count} agent" .goat-flow/architecture.md; then
                pass "Architecture doc sub-breakdown matches code (setup: ${setup_count}, agent: ${agent_count})"
            else
                fail "Architecture doc sub-breakdown mismatch - expected ${setup_count} setup + ${agent_count} agent in .goat-flow/architecture.md"
            fi
        fi
    else
        skip "Architecture count validation (dist/ not fully built or architecture.md missing)"
    fi

    # Check current setup guidance only when the registry provided a count.
    # Release snapshots, logs and learning-loop entries can legitimately describe older totals.
    if [[ -n "$setup_count" ]]; then
        b8a3_ok=true
        # Check downstream instructions and orientation docs for stale setup-check totals.
        for doc in CLAUDE.md AGENTS.md .goat-flow/code-map.md CONTRIBUTING.md; do
            [[ -f "$doc" ]] || continue
            stale=$(grep -oE '[0-9]+ setup' "$doc" 2>/dev/null | grep -Fv "${setup_count} setup" | head -1 || true)
            # A stale published count can mislead agents about coverage and needs repair.
            if [[ -n "$stale" ]]; then
                fail "Downstream doc sub-breakdown drift in ${doc}: found '${stale}' (expected '${setup_count} setup')"
                b8a3_ok=false
            fi
        done
        # Report downstream count consistency only when no stale total was found.
        if $b8a3_ok; then
            pass "Downstream docs match setup sub-breakdown (${setup_count} setup)"
        fi
    fi

    # Ask the same compiled checks for their IDs so setup guides cannot direct a user to a retired check.
    if [[ -n "$build_count" ]]; then
        check_ids=$(node --input-type=module -e "const s=await import('./dist/cli/audit/check-goat-flow.js');const a=await import('./dist/cli/audit/check-agent-setup.js');[...s.SETUP_CHECKS,...a.AGENT_CHECKS].forEach(c=>console.log(c.id))" 2>/dev/null || echo "")
        b8b_ok=true
        # Check documented audit IDs against the live registry before agents rely on them.
        while IFS= read -r ref; do
            id=$(echo "$ref" | grep -oP '[\w.-]+' | tail -1)
            # An ID missing from the registry sends readers to a check that cannot run.
            if [[ -n "$id" ]] && ! echo "$check_ids" | grep -q "^${id}$"; then
                fail "Setup doc references non-existent check ID: $id"
                b8b_ok=false
            fi
        done < <(grep -ohP '\(check [\w.-]+\)' workflow/setup/*.md 2>/dev/null || true)
        # Report valid documented check IDs only when every inspected reference resolves.
        if $b8b_ok; then
            pass "Setup doc check IDs are valid"
        fi
    fi

    # Verify that the code-map.md scripts list matches filesystem entries so readers can find the available commands.
    if [[ -f .goat-flow/code-map.md ]]; then
        listed_scripts=$(awk '
            /^## scripts\/ -- Shell scripts/ { in_section=1; next }
            in_section && /^## / { in_section=0 }
            in_section
        ' .goat-flow/code-map.md | grep -oE '[a-z][a-zA-Z0-9_.-]*\.(sh|mjs)' | sort -u || true)
        actual_scripts=$(find scripts/ -maxdepth 1 -type f \( -name '*.sh' -o -name '*.mjs' \) -printf '%f\n' | sort -u)
        # The code-map script list must match the current script inventory to remain useful.
        if [[ "$listed_scripts" == "$actual_scripts" ]]; then
            pass "code-map.md scripts list matches scripts/ filesystem"
        else
            fail "code-map.md scripts list drifts from scripts/ filesystem"
            diff <(echo "$actual_scripts") <(echo "$listed_scripts") 2>&1 | head -10 | details_pipe
        fi
    fi

    # The code map lists both the shipped hooks and the copies used in this checkout.
    if [[ -f .goat-flow/code-map.md ]]; then
        # Check each tree separately so the report identifies whether the source or the installed hooks need attention.
        for hook_dir in workflow/hooks .goat-flow/hooks; do
            [[ -d "$hook_dir" ]] || continue
            # Each child row under the section's hooks/ node names one member in its third whitespace-delimited field.
            listed_hook_members=$(awk -v section="^## ${hook_dir%%/*}" '
                /^## / { in_section = ($0 ~ section) }
                in_section && /^├── hooks\// { in_block=1; next }
                in_block && !/^│   / { in_block=0 }
                in_block { print $3 }
            ' .goat-flow/code-map.md | sort -u || true)
            actual_hook_members=$(find "$hook_dir" -mindepth 1 -maxdepth 1 \( -type d -printf '%f/\n' \) -o \( -type f \( -name '*.sh' -o -name '*.mjs' -o -name '*.cjs' -o -name '*.cts' \) -printf '%f\n' \) | sort -u)
            # A member missing from the map hides a required runtime file from the next maintainer.
            if [[ "$listed_hook_members" == "$actual_hook_members" ]]; then
                pass "code-map.md $hook_dir/ inventory matches filesystem"
            else
                fail "code-map.md $hook_dir/ inventory drifts from filesystem"
                diff <(echo "$actual_hook_members") <(echo "$listed_hook_members") 2>&1 | head -10 | details_pipe
            fi
        done
    fi
fi

# Keep server routes discoverable even when preflight could not load the audit registry.
check_server_code_map

# Check the full setup prompt independently of upgrade instructions that mention some of the same files.
if setup_doc_check=$(node --input-type=module 2>&1 <<'NODE'
import { readFileSync, statSync } from "node:fs";

const source = readFileSync("src/cli/prompt/compose-setup.ts", "utf8");
const agents = Object.keys(JSON.parse(readFileSync("workflow/manifest.json", "utf8")).agents);
// If the setup file list disappears, the empty result below must expose the missing agent guides.
const guideBlock = source.match(/^const SETUP_FILES\b[^{]*\{([^}]*)\}/mu)?.[1] ?? "";
const guides = new Map(
  [...guideBlock.matchAll(/^\s*(\w+):\s*["'](workflow\/setup\/agents\/[\w.-]+\.md)["']/gmu)]
    .map(([, agent, path]) => [agent, path]),
);
// If the renderer cannot be found, every required step needs a discovery error.
const renderer = source.match(/^function renderFullSetup\b[\s\S]*?^\}/mu)?.[0] ?? "";
const steps = [...renderer.matchAll(/\b(\d{2})-[\w-]+\.md\b/gu)];
const problems = [];
// An empty or out-of-date guide list can leave an agent without setup instructions.
if (!agents.length || agents.length !== guides.size || agents.some(agent => !guides.has(agent))) {
  problems.push("SETUP_FILES must name a guide for every agent in workflow/manifest.json");
}
// Step 03 is handled by the install command before the prompt sends users to the numbered guides.
for (const number of ["01", "02", "04", "05", "06"]) {
  // Name the missing step even when its Markdown file still exists on disk.
  if (!steps.some(match => match[1] === number)) problems.push("renderFullSetup is missing step " + number);
}
// Check that each guide and setup step named by the prompt leads to a real file.
for (const path of [...guides.values(), ...steps.map(match => "workflow/setup/" + match[0])]) {
  // A folder or missing path leaves the person running setup without a guide.
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) problems.push("Missing: " + path);
}
// Show all broken setup references together and fail the check so a partial guide cannot pass.
if (problems.length) {
  console.log(problems.join("\n"));
  process.exitCode = 1;
}
NODE
); then
    pass "compose-setup.ts agent guides and numbered setup steps exist"
else
    fail "compose-setup.ts has missing or unreadable setup references"
    printf '%s\n' "$setup_doc_check" | details_pipe
fi

# Compare the dashboard's concern list with the compiled audit when both sources are available.
if [[ -f dist/cli/audit/harness/index.js ]] && [[ -f src/dashboard/views/home.html ]]; then
    code_keys=$(node --input-type=module -e "
      const q=await import('./dist/cli/audit/harness/index.js');
      const keys=[...new Set(q.HARNESS_CHECKS.map(c=>c.concern))].sort();
      console.log(keys.join(','))
    " 2>/dev/null || echo "")
    html_keys=$(grep -oP "concernKeys:\s*\[([^\]]+)\]" src/dashboard/views/home.html \
        | head -1 | grep -oP "'[^']+'" | tr -d "'" | sort | paste -sd, 2>/dev/null || echo "")
    # Both the registry and dashboard markup must supply concern keys before comparison.
    if [[ -n "$code_keys" ]] && [[ -n "$html_keys" ]]; then
        # Matching concern keys keep the dashboard aligned with the harness checks it presents.
        if [[ "$code_keys" == "$html_keys" ]]; then
            pass "Dashboard concern keys match harness checks"
        else
            fail "Dashboard concern keys mismatch: code=[$code_keys] html=[$html_keys]"
        fi
    else
        skip "Dashboard concern key sync (could not extract keys)"
    fi
fi

# Use the manifest as the reference for the view names documented in the architecture guide.
if [[ -f workflow/manifest.json ]] && [[ -f .goat-flow/architecture.md ]]; then
    # Validate documented dashboard view names against current navigation.
    if dashboard_view_doc_check=$(node --input-type=module <<'NODE'
import { readFileSync } from "node:fs";

const manifest = JSON.parse(readFileSync("workflow/manifest.json", "utf8"));
const views = [...manifest.facts.dashboard_views].sort();
const expected = views.join(", ");
const architecture = readFileSync(".goat-flow/architecture.md", "utf8");
const requiredSnippets = [
  `views for ${expected}`,
  `Page views (${expected})`,
];
const missing = requiredSnippets.filter((snippet) => !architecture.includes(snippet));

// The architecture names dashboard views in two places. Report the expected list when either description drifts.
if (missing.length > 0) {
  console.log(`Expected dashboard views: ${expected}`);
  // Show the exact wording needed at each stale location.
  for (const snippet of missing) {
    console.log(`Missing architecture snippet: ${snippet}`);
  }
  process.exit(1);
}
NODE
    ); then
        pass "Dashboard view names match manifest and architecture prose"
    else
        fail "Dashboard view names drift between manifest and architecture prose"
        printf '%s\n' "$dashboard_view_doc_check" | details_pipe
    fi
fi


return 0
}

# Compare local skill guides and references with the templates users receive when they install the package.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_sync() {
# ── Skill Docs Sync ─────────────────────────────────────────────────
section "Skill Docs Sync"
# A checkout missing either reference index gets a skip for this comparison.
if [[ -f workflow/skills/reference/README.md ]] && [[ -f .goat-flow/skill-docs/README.md ]]; then
    # A stale index can send an installed agent to a different guide from the one in the package.
    if diff -q workflow/skills/reference/README.md .goat-flow/skill-docs/README.md >/dev/null 2>&1; then
        pass "skill-docs README.md: template and installed copy match"
    else
        fail "skill-docs README.md: template (workflow/skills/reference/) and installed (.goat-flow/skill-docs/) differ"
    fi
else
    skip "skill-docs README.md sync (one or both files missing)"
fi
# Compare the shared preamble only when both copies are available to read.
if [[ -f workflow/skills/reference/skill-preamble.md ]] && [[ -f .goat-flow/skill-docs/skill-preamble.md ]]; then
    # A difference changes the instructions an agent sees before any skill runs.
    if diff -q workflow/skills/reference/skill-preamble.md .goat-flow/skill-docs/skill-preamble.md >/dev/null 2>&1; then
        pass "skill-preamble.md: template and installed copy match"
    else
        fail "skill-preamble.md: template (workflow/skills/reference/) and installed (.goat-flow/skill-docs/) differ"
    fi
else
    skip "skill-preamble.md sync (one or both files missing)"
fi
# Skip the conventions check if either the template or the installed guide is absent.
if [[ -f workflow/skills/reference/skill-conventions.md ]] && [[ -f .goat-flow/skill-docs/skill-conventions.md ]]; then
    # A local edit can give this checkout different rules for delegating and reporting work.
    if diff -q workflow/skills/reference/skill-conventions.md .goat-flow/skill-docs/skill-conventions.md >/dev/null 2>&1; then
        pass "skill-conventions.md: template and installed copy match"
    else
        fail "skill-conventions.md: template (workflow/skills/reference/) and installed (.goat-flow/skill-docs/) differ"
    fi
else
    skip "skill-conventions.md sync (one or both files missing)"
fi
# Compare the playbook indexes when setup has provided a local copy alongside the source.
if [[ -f workflow/skills/playbooks/README.md ]] && [[ -f .goat-flow/skill-docs/playbooks/README.md ]]; then
    # Users need the same list of tools and guides after installation.
    if diff -q workflow/skills/playbooks/README.md .goat-flow/skill-docs/playbooks/README.md >/dev/null 2>&1; then
        pass "skill-docs playbooks README.md: template and installed copy match"
    else
        fail "skill-docs playbooks README.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "skill-docs playbooks README.md sync (one or both files missing)"
fi
# Image creation needs both guides. A missing copy fails this check just like a mismatched one.
if cmp -s workflow/skills/playbooks/ai-image-creation.md .goat-flow/skill-docs/playbooks/ai-image-creation.md; then
    pass "ai-image-creation.md: template and installed copy match"
else
    fail "ai-image-creation.md: template and installed copy differ or a copy is missing"
fi
# A missing or altered bug guide can change how agents prepare GitHub issues.
if cmp -s workflow/skills/playbooks/github-bug-issues.md .goat-flow/skill-docs/playbooks/github-bug-issues.md; then
    pass "github-bug-issues.md: template and installed copy match"
else
    fail "github-bug-issues.md: template and installed copy differ or a copy is missing"
fi
if cmp -s workflow/skills/playbooks/ticket-notes.md .goat-flow/skill-docs/playbooks/ticket-notes.md; then
    pass "ticket-notes.md: template and installed copy match"
else
    fail "ticket-notes.md: template and installed copy differ or a copy is missing"
fi
# Compare the review response guide separately from issue filing so reviewers can identify which workflow differs.
if cmp -s workflow/skills/playbooks/answering-review-comments.md .goat-flow/skill-docs/playbooks/answering-review-comments.md; then
    pass "answering-review-comments.md: template and installed copy match"
else
    fail "answering-review-comments.md: template and installed copy differ or a copy is missing"
fi
# Both copies of the GIF instructions must match the procedure users follow to record a manual test.
if cmp -s workflow/skills/playbooks/manual-test-gif.md .goat-flow/skill-docs/playbooks/manual-test-gif.md; then
    pass "manual-test-gif.md: template and installed copy match"
else
    fail "manual-test-gif.md: template and installed copy differ or a copy is missing"
fi
# Flag missing or changed Semgrep instructions before an agent relies on them for a local scan.
if cmp -s workflow/skills/playbooks/semgrep.md .goat-flow/skill-docs/playbooks/semgrep.md; then
    pass "semgrep.md: template and installed copy match"
else
    fail "semgrep.md: template and installed copy differ or a copy is missing"
fi
# The installed Gitleaks guide must describe the same file and history scans as the shipped copy.
if cmp -s workflow/skills/playbooks/gitleaks.md .goat-flow/skill-docs/playbooks/gitleaks.md; then
    pass "gitleaks.md: template and installed copy match"
else
    fail "gitleaks.md: template and installed copy differ or a copy is missing"
fi
# Keep the procedure for testing a security fix consistent between local and newly installed projects.
if cmp -s workflow/skills/playbooks/security-regression-testing.md .goat-flow/skill-docs/playbooks/security-regression-testing.md; then
    pass "security-regression-testing.md: template and installed copy match"
else
    fail "security-regression-testing.md: template and installed copy differ or a copy is missing"
fi
# A mismatched guide can change how an agent handles runtime evidence supplied by the user.
if cmp -s workflow/skills/playbooks/passive-runtime-evidence.md .goat-flow/skill-docs/playbooks/passive-runtime-evidence.md; then
    pass "passive-runtime-evidence.md: template and installed copy match"
else
    fail "passive-runtime-evidence.md: template and installed copy differ or a copy is missing"
fi
# Both guides are required. A missing copy must fail preflight so installed agents get the same dismissal and private reply rules as the source.
if cmp -s workflow/skills/playbooks/dependabot.md .goat-flow/skill-docs/playbooks/dependabot.md; then
    pass "dependabot.md: template and installed copy match"
else
    fail "dependabot.md: template and installed copy differ or a copy is missing"
fi
if cmp -s workflow/skills/playbooks/vulnerability-report-triage.md .goat-flow/skill-docs/playbooks/vulnerability-report-triage.md; then
    pass "vulnerability-report-triage.md: template and installed copy match"
else
    fail "vulnerability-report-triage.md: template and installed copy differ or a copy is missing"
fi
if cmp -s workflow/skills/playbooks/security-incident-handoff.md .goat-flow/skill-docs/playbooks/security-incident-handoff.md; then
    pass "security-incident-handoff.md: template and installed copy match"
else
    fail "security-incident-handoff.md: template and installed copy differ or a copy is missing"
fi
# The repository and installed actionlint guides must agree on how to check a workflow.
if cmp -s workflow/skills/playbooks/actionlint.md .goat-flow/skill-docs/playbooks/actionlint.md; then
    pass "actionlint.md: template and installed copy match"
else
    fail "actionlint.md: template and installed copy differ or a copy is missing"
fi
# Both copies must give the same instructions for preserving evidence before a Cypress run.
if cmp -s workflow/skills/playbooks/cypress.md .goat-flow/skill-docs/playbooks/cypress.md; then
    pass "cypress.md: template and installed copy match"
else
    fail "cypress.md: template and installed copy differ or a copy is missing"
fi
# The playbook runs the installed recorder, so a stale copy would record with different code from the shipped source.
if cmp -s workflow/skills/playbooks/manual-test-gif-capture.py .goat-flow/skill-docs/playbooks/manual-test-gif-capture.py; then
    pass "manual-test-gif-capture.py: template and installed copy match"
else
    fail "manual-test-gif-capture.py: template and installed copy differ or a copy is missing"
fi
# If either browser guide is absent, preflight reports the comparison as skipped.
if [[ -f workflow/skills/playbooks/browser-use.md ]] && [[ -f .goat-flow/skill-docs/playbooks/browser-use.md ]]; then
    # Differences here can change how an agent checks a page the user asked it to inspect.
    if diff -q workflow/skills/playbooks/browser-use.md .goat-flow/skill-docs/playbooks/browser-use.md >/dev/null 2>&1; then
        pass "browser-use.md: template and installed copy match"
    else
        fail "browser-use.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "browser-use.md sync (one or both files missing)"
fi
# Check the comment guide only where both versions are present.
if [[ -f workflow/skills/playbooks/code-comments.md ]] && [[ -f .goat-flow/skill-docs/playbooks/code-comments.md ]]; then
    # Local changes to this guide can alter what an agent documents about a return value or failure.
    if diff -q workflow/skills/playbooks/code-comments.md .goat-flow/skill-docs/playbooks/code-comments.md >/dev/null 2>&1; then
        pass "code-comments.md: template and installed copy match"
    else
        fail "code-comments.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "code-comments.md sync (one or both files missing)"
fi
# The Gruff instructions can only be compared with an installed copy.
if [[ -f workflow/skills/playbooks/gruff-code-quality.md ]] && [[ -f .goat-flow/skill-docs/playbooks/gruff-code-quality.md ]]; then
    # A mismatch can give users a different procedure for reviewing analyzer findings.
    if diff -q workflow/skills/playbooks/gruff-code-quality.md .goat-flow/skill-docs/playbooks/gruff-code-quality.md >/dev/null 2>&1; then
        pass "gruff-code-quality.md: template and installed copy match"
    else
        fail "gruff-code-quality.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "gruff-code-quality.md sync (one or both files missing)"
fi
# Skip this comparison if the naming guide is absent from either location.
if [[ -f workflow/skills/playbooks/naming-and-placement.md ]] && [[ -f .goat-flow/skill-docs/playbooks/naming-and-placement.md ]]; then
    # A local rename should follow the same compatibility rules as a rename in a newly installed project.
    if diff -q workflow/skills/playbooks/naming-and-placement.md .goat-flow/skill-docs/playbooks/naming-and-placement.md >/dev/null 2>&1; then
        pass "naming-and-placement.md: template and installed copy match"
    else
        fail "naming-and-placement.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "naming-and-placement.md sync (one or both files missing)"
fi
# Compare the observability playbooks when both copies exist.
if [[ -f workflow/skills/playbooks/observability.md ]] && [[ -f .goat-flow/skill-docs/playbooks/observability.md ]]; then
    # Divergent guidance can change which diagnostics an agent records for an operator.
    if diff -q workflow/skills/playbooks/observability.md .goat-flow/skill-docs/playbooks/observability.md >/dev/null 2>&1; then
        pass "observability.md: template and installed copy match"
    else
        fail "observability.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "observability.md sync (one or both files missing)"
fi
# A missing changelog guide leaves this comparison unverified.
if [[ -f workflow/skills/playbooks/changelog.md ]] && [[ -f .goat-flow/skill-docs/playbooks/changelog.md ]]; then
    # A contributor following the local guide should describe a release the same way the shipped guide requests.
    if diff -q workflow/skills/playbooks/changelog.md .goat-flow/skill-docs/playbooks/changelog.md >/dev/null 2>&1; then
        pass "changelog.md: template and installed copy match"
    else
        fail "changelog.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "changelog.md sync (one or both files missing)"
fi
# Check page capture instructions if the checkout includes the template and the local guide.
if [[ -f workflow/skills/playbooks/page-capture.md ]] && [[ -f .goat-flow/skill-docs/playbooks/page-capture.md ]]; then
    # A mismatch can change how the agent records visual evidence for the user.
    if diff -q workflow/skills/playbooks/page-capture.md .goat-flow/skill-docs/playbooks/page-capture.md >/dev/null 2>&1; then
        pass "page-capture.md: template and installed copy match"
    else
        fail "page-capture.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "page-capture.md sync (one or both files missing)"
fi
# Compare available release-note guides separately from the changelog instructions.
if [[ -f workflow/skills/playbooks/release-notes.md ]] && [[ -f .goat-flow/skill-docs/playbooks/release-notes.md ]]; then
    # Different guidance here can change what a user learns about upgrading.
    if diff -q workflow/skills/playbooks/release-notes.md .goat-flow/skill-docs/playbooks/release-notes.md >/dev/null 2>&1; then
        pass "release-notes.md: template and installed copy match"
    else
        fail "release-notes.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "release-notes.md sync (one or both files missing)"
fi
# Compare sentence guidance where both copies exist. An absent copy leaves the comparison skipped.
if [[ -f workflow/skills/playbooks/writing-sentence-diagnostics.md ]] && [[ -f .goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md ]]; then
    # A stale guide can change the advice a writer receives about a single sentence.
    if diff -q workflow/skills/playbooks/writing-sentence-diagnostics.md .goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md >/dev/null 2>&1; then
        pass "writing-sentence-diagnostics.md: template and installed copy match"
    else
        fail "writing-sentence-diagnostics.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "writing-sentence-diagnostics.md sync (one or both files missing)"
fi
# Review the structure guide separately because it addresses whole passages.
if [[ -f workflow/skills/playbooks/writing-structure-diagnostics.md ]] && [[ -f .goat-flow/skill-docs/playbooks/writing-structure-diagnostics.md ]]; then
    # A local revision can change how an agent organises a document for readers.
    if diff -q workflow/skills/playbooks/writing-structure-diagnostics.md .goat-flow/skill-docs/playbooks/writing-structure-diagnostics.md >/dev/null 2>&1; then
        pass "writing-structure-diagnostics.md: template and installed copy match"
    else
        fail "writing-structure-diagnostics.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "writing-structure-diagnostics.md sync (one or both files missing)"
fi
if cmp -s workflow/skills/playbooks/agent-instruction-files.md .goat-flow/skill-docs/playbooks/agent-instruction-files.md; then
    pass "agent-instruction-files.md: template and installed copy match"
else
    fail "agent-instruction-files.md: template and installed copy differ or a copy is missing"
fi
# Compare the agent-facing guide when both copies are present.
if [[ -f workflow/skills/playbooks/writing-agent-facing-instructions.md ]] && [[ -f .goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md ]]; then
    # Changes here can affect instructions a skill author writes for another agent.
    if diff -q workflow/skills/playbooks/writing-agent-facing-instructions.md .goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md >/dev/null 2>&1; then
        pass "writing-agent-facing-instructions.md: template and installed copy match"
    else
        fail "writing-agent-facing-instructions.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "writing-agent-facing-instructions.md sync (one or both files missing)"
fi
# Check prose intended for people separately from instructions intended for agents.
if [[ -f workflow/skills/playbooks/writing-human-facing-prose.md ]] && [[ -f .goat-flow/skill-docs/playbooks/writing-human-facing-prose.md ]]; then
    # A different installed guide can change when an agent rewrites a reader's text.
    if diff -q workflow/skills/playbooks/writing-human-facing-prose.md .goat-flow/skill-docs/playbooks/writing-human-facing-prose.md >/dev/null 2>&1; then
        pass "writing-human-facing-prose.md: template and installed copy match"
    else
        fail "writing-human-facing-prose.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "writing-human-facing-prose.md sync (one or both files missing)"
fi
# Check the guide for preserving meaning when both the local and shipped versions are available.
if [[ -f workflow/skills/playbooks/writing-fidelity-audit.md ]] && [[ -f .goat-flow/skill-docs/playbooks/writing-fidelity-audit.md ]]; then
    # A mismatch can change how a writer checks that a rewrite preserves the original claims.
    if diff -q workflow/skills/playbooks/writing-fidelity-audit.md .goat-flow/skill-docs/playbooks/writing-fidelity-audit.md >/dev/null 2>&1; then
        pass "writing-fidelity-audit.md: template and installed copy match"
    else
        fail "writing-fidelity-audit.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "writing-fidelity-audit.md sync (one or both files missing)"
fi
# Hook maintainers need the same policy-test workflow that consumer agents receive.
if [[ -f workflow/skills/playbooks/hook-policy-testing.md ]] && [[ -f .goat-flow/skill-docs/playbooks/hook-policy-testing.md ]]; then
    # Matching copies prevent a local policy test from differing from shipped guidance.
    if diff -q workflow/skills/playbooks/hook-policy-testing.md .goat-flow/skill-docs/playbooks/hook-policy-testing.md >/dev/null 2>&1; then
        pass "hook-policy-testing.md: template and installed copy match"
    else
        fail "hook-policy-testing.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "hook-policy-testing.md sync (one or both files missing)"
fi
# The authoring reference must match so users receive the same enrollment contract as maintainers.
if [[ -f workflow/skills/playbooks/skill-playbook-authoring-sync.md ]] && [[ -f .goat-flow/skill-docs/playbooks/skill-playbook-authoring-sync.md ]]; then
    # Matching content means installed users receive the exact contract maintained in workflow source.
    if diff -q workflow/skills/playbooks/skill-playbook-authoring-sync.md .goat-flow/skill-docs/playbooks/skill-playbook-authoring-sync.md >/dev/null 2>&1; then
        pass "skill-playbook-authoring-sync.md: template and installed copy match"
    else
        fail "skill-playbook-authoring-sync.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "skill-playbook-authoring-sync.md sync (one or both files missing)"
fi
# Test decisions must not differ between maintainers and installed consumers.
if [[ -f workflow/skills/playbooks/test-selection.md ]] && [[ -f .goat-flow/skill-docs/playbooks/test-selection.md ]]; then
    # A local change can alter which tests agents recommend keeping or replacing.
    if diff -q workflow/skills/playbooks/test-selection.md .goat-flow/skill-docs/playbooks/test-selection.md >/dev/null 2>&1; then
        pass "test-selection.md: template and installed copy match"
    else
        fail "test-selection.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/playbooks/) differ"
    fi
else
    skip "test-selection.md sync (one or both files missing)"
fi
# The installed skill-testing index uses README.md, so compare it with the source playbook under its original name.
if [[ -f workflow/skills/playbooks/skill-quality-testing.md ]] && [[ -f .goat-flow/skill-docs/skill-quality-testing/README.md ]]; then
    # An outdated index can send skill authors to the wrong test procedure.
    if diff -q workflow/skills/playbooks/skill-quality-testing.md .goat-flow/skill-docs/skill-quality-testing/README.md >/dev/null 2>&1; then
        pass "skill-quality-testing.md: template and installed copy match"
    else
        fail "skill-quality-testing.md: template (workflow/skills/playbooks/) and installed (.goat-flow/skill-docs/skill-quality-testing/) differ"
    fi
else
    skip "skill-quality-testing.md sync (one or both files missing)"
fi
# Compare each topical skill-testing reference with its installed counterpart.
for topical in tdd-iteration adversarial-framing deployment; do
    tpl="workflow/skills/playbooks/skill-quality-testing/${topical}.md"
    inst=".goat-flow/skill-docs/skill-quality-testing/${topical}.md"
    # Missing guides are reported by topic, so one absent guide does not skip the others.
    if [[ -f "$tpl" ]] && [[ -f "$inst" ]]; then
        # A changed topic can alter the checks an installed agent runs before deployment.
        if diff -q "$tpl" "$inst" >/dev/null 2>&1; then
            pass "skill-quality-testing/${topical}.md: template and installed copy match"
        else
            fail "skill-quality-testing/${topical}.md: template (workflow/skills/playbooks/skill-quality-testing/) and installed (.goat-flow/skill-docs/skill-quality-testing/) differ"
        fi
    else
        skip "skill-quality-testing/${topical}.md sync (one or both files missing)"
    fi
done

# Skill SKILL.md Parity compares file bytes, including whitespace and frontmatter order.
# Use `goat-flow audit --check-drift` for a comparison that normalises YAML.
section "Skill SKILL.md Parity"
skill_parity_ok=true
# Check supported skills for installed workflows that diverge from canonical source.
while IFS= read -r skill_name; do
    # Inspect every declared skill file, including supporting references.
    while IFS= read -r relative_file; do
        [[ -n "$relative_file" ]] || continue
        template="workflow/skills/${skill_name}/${relative_file}"
        # A missing canonical skill file means the release cannot be installed completely.
        if [[ ! -f "$template" ]]; then
            fail "Skill template missing: ${template}"
            skill_parity_ok=false
            continue
        fi
        # Compare installed agent roots while leaving absent runtimes out of this parity check.
        while IFS= read -r agent_dir; do
            # A project with only one agent installed needs no copies for the other agents.
            [[ -d "$agent_dir" ]] || continue
            installed="${agent_dir}/${skill_name}/${relative_file}"
            # A missing installed skill file leaves the agent without part of its declared workflow.
            if [[ ! -f "$installed" ]]; then
                fail "Skill file missing: ${installed}"
                skill_parity_ok=false
                continue
            fi
            # Different installed skill bytes can give agents inconsistent instructions and fail parity.
            if ! diff -q "$template" "$installed" >/dev/null 2>&1; then
                fail "Skill file diverged: ${template} vs ${installed}"
                skill_parity_ok=false
            fi
        done < <(manifest_eval skill-roots)
    done < <(manifest_eval skill-files "$skill_name")
done < <(manifest_eval supported-skills)
# Report skill parity only after all inspected canonical and installed files agree.
if [[ "$skill_parity_ok" == true ]]; then
    pass "All installed skill files match workflow templates"
fi


return 0
}

# Report broken project paths, Markdown links and package README links separately so maintainers know which copy to repair.
# shellcheck disable=SC2329 # -- Invoked through check_$1 in the generated worker.
check_links() {
# ── Path Integrity ───────────────────────────────────────────────────
section "Path Integrity"
# A successful path-integrity check confirms inspected internal references resolve.
if pi_output=$(bash scripts/check-path-integrity.sh . 2>&1); then
    pass "All internal path references resolve"
else
    # Process substitution keeps fail() in the current shell so each broken reference contributes to the final error count.
    while IFS= read -r line; do
        fail "$line"
    done < <(printf '%s\n' "$pi_output" | grep "^FAIL:" || true)
fi

# ── Markdown Links ───────────────────────────────────────────────────
section "Markdown Links"
# A successful link report confirms the inspected documentation links resolve.
if ml_output=$(bash scripts/check-markdown-links.sh . 2>&1) && grep -q "^All" <<< "$ml_output"; then
    link_count=$(grep -oP '\d+' <<< "$ml_output" | head -1)
    pass "All $link_count markdown links resolve"
else
    # Show each broken Markdown link separately so the maintainer can repair it.
    while IFS= read -r line; do
        fail "$line"
    done < <(printf '%s\n' "$ml_output" | grep "^BROKEN" || true)
fi

# ── Package README Links ─────────────────────────────────────────────
section "Package README Links"
# Run the package-link checker when this checkout provides it.
if [[ -f scripts/check-package-readme-links.mjs ]]; then
    package_link_output=$(node scripts/check-package-readme-links.mjs 2>&1) && package_link_exit=0 || package_link_exit=$?
    # A successful package-link check validates links in the published README context.
    if [[ "$package_link_exit" -eq 0 ]]; then
        pass "$package_link_output"
    else
        fail "Package README link check failed (exit $package_link_exit)"
        echo "$package_link_output" | head -10 | details_pipe
    fi
else
    skip "Package README link check (scripts/check-package-readme-links.mjs missing)"
fi


return 0
}

# Save the worker's totals on exit so the parent can include the checks that finished before an interruption.
# shellcheck disable=SC2329 # -- Invoked by the generated worker EXIT trap.
finish_preflight_worker() {
    local status=$?
    trap - EXIT
    _record_section_elapsed
    # A successful final command must still leave the job failed if an earlier check recorded an error.
    if [[ "$errors" -gt 0 && "$status" -eq 0 ]]; then status=1; fi
    printf '%s %s %s %s\n' "$status" "$checks" "$errors" "$warnings" > "$PREFLIGHT_WORKER_RESULT"
    exit "$status"
}

# Stop each active runner and wait for it to clean up its test processes before removing the report files.
# shellcheck disable=SC2329 # -- Invoked by _on_exit during EXIT handling.
stop_preflight_workers() {
    local pid
    # On interruption, ask all active runners to stop before waiting for any one of them.
    for pid in "${preflight_pids[@]:-}"; do
        [[ -z "$pid" ]] || kill -TERM "$pid" 2>/dev/null || true
    done
    # Wait for shutdown so a cancelled test cannot keep writing into the next run.
    for pid in "${preflight_pids[@]:-}"; do
        [[ -z "$pid" ]] || wait "$pid" 2>/dev/null || true
    done
}

# Give each worker the same checks and project settings without copying the entire environment into the temporary script.
write_preflight_worker() {
    {
        printf '#!/usr/bin/env bash\nset -euo pipefail\n'
        declare -f
        declare -p ROOT_DIR MANIFEST_PATH manifest_cache_keys manifest_cache_values manifest_cache_ready skip_tests preflight_heartbeat_seconds
        cat <<'WORKER'
cd "$ROOT_DIR"
preflight_worker=1
_is_tty=0
LEDGER="$2"
PREFLIGHT_WORKER_RESULT="$3"
PREFLIGHT_BUILD_READY="$4"
current_section=""
section_start=$(now_ms)
checks=0
errors=0
warnings=0
: > "$LEDGER"
trap finish_preflight_worker EXIT
"check_$1"
WORKER
    } > "$LEDGER_DIR/worker.sh"
}

# Run up to four preflight jobs at a time. The package test runner separately limits how many test files run together.
run_preflight_workers() {
    local -a names=(typescript shell contracts tests dependency gruff audit memory content drift sync links)
    local -a started=() finished=()
    local active=0 remaining=${#names[@]} index name status progress_fd can_start
    preflight_pids=()
    cache_manifest_inventory
    write_preflight_worker
    # Keep scheduling until every check has a result, including checks delayed by the build.
    # Bash can silently drop a trapped signal that arrives while a loop runs `continue`, so skip jobs with `if` here or an interrupt may be ignored.
    while (( remaining > 0 )); do
        # Collect finished jobs first so waiting checks can use their places.
        for index in "${!names[@]}"; do
            # A stopped process may have crashed before saving its totals. Retain its exit status separately.
            if [[ "${started[$index]:-0}" -eq 1 && "${finished[$index]:-0}" -eq 0 ]] && ! kill -0 "${preflight_pids[index]}" 2>/dev/null; then
                # Capture a failed job's status without letting it end the rest of preflight.
                if wait "${preflight_pids[index]}"; then status=0; else status=$?; fi
                printf '%s\n' "$status" > "$LEDGER_DIR/${names[$index]}.exit"
                preflight_pids[index]=""
                finished[index]=1
                active=$((active - 1))
                remaining=$((remaining - 1))
            fi
        done
        # Start each outstanding check once, up to the four-job limit.
        for index in "${!names[@]}"; do
            name="${names[$index]}"
            can_start=1
            case "$name" in
                tests|audit|memory|content|drift|gruff|links)
                    # Wait for compilation and CLI permissions, or for the build worker to exit if it never signalled readiness.
                    [[ -f "$LEDGER_DIR/build.ready" || "${finished[0]:-0}" -eq 1 ]] || can_start=0 ;;
            esac
            if [[ "$can_start" -eq 1 && "${started[$index]:-0}" -eq 0 && "$active" -lt 4 ]]; then
                local -a runner=(scripts/preflight-command-runner.mjs --timeout-seconds 0 --heartbeat-seconds "$preflight_heartbeat_seconds" --label "Preflight $name")
                progress_fd=""
                # An interactive run can show elapsed time immediately while the job's diagnostics stay with its final report.
                if [[ "$_is_tty" -eq 1 ]]; then
                    exec {progress_fd}>&1
                    runner+=(--progress-fd "$progress_fd")
                fi
                node "${runner[@]}" -- bash "$LEDGER_DIR/worker.sh" "$name" "$LEDGER_DIR/$name.tsv" "$LEDGER_DIR/$name.result" "$LEDGER_DIR/build.ready" > "$LEDGER_DIR/$name.output" 2>&1 &
                preflight_pids[index]=$!
                [[ -z "$progress_fd" ]] || exec {progress_fd}>&-
                started[index]=1
                active=$((active + 1))
            fi
        done
        (( remaining == 0 )) || sleep 0.05
    done
}

# Present sections in a fixed order and use each worker's totals, since one report row can represent several warnings.
merge_preflight_workers() {
    local name status worker_status worker_checks worker_errors worker_warnings label
    local -a order=(shell contracts typescript tests dependency gruff audit memory content drift sync links)
    # Read the sections in report order so timing differences cannot rearrange the output.
    for name in "${order[@]}"; do
        status=$(cat "$LEDGER_DIR/$name.exit")
        # Give a job that stopped before its first check a heading so its failure has a visible location.
        if [[ ! -s "$LEDGER_DIR/$name.tsv" ]] && { [[ "$status" -ne 0 ]] || [[ ! -f "$LEDGER_DIR/$name.result" ]]; }; then
            printf 'SECTION\tPreflight %s\n' "$name" > "$LEDGER_DIR/$name.tsv"
        fi
        # Keep any completed rows even if the worker stopped before recording its totals.
        if [[ -f "$LEDGER_DIR/$name.tsv" ]]; then cat "$LEDGER_DIR/$name.tsv" >> "$LEDGER"; fi
        # Use recorded totals when available. A missing result means the worker failed to finish.
        if [[ -f "$LEDGER_DIR/$name.result" ]]; then
            read -r worker_status worker_checks worker_errors worker_warnings < "$LEDGER_DIR/$name.result"
            checks=$((checks + worker_checks))
            errors=$((errors + worker_errors))
            warnings=$((warnings + worker_warnings))
        else
            worker_errors=0
            worker_status=1
        fi
        current_section=$(awk -F '\t' '$1=="SECTION" { section=$2 } END { print section }' "$LEDGER_DIR/$name.tsv" 2>/dev/null || true)
        # Either the command runner or the check itself can signal a failed job.
        if [[ "$status" -ne 0 || "$worker_status" -ne 0 ]]; then
            # Add a general failure only if the checks left no specific error for the user.
            if [[ "$worker_errors" -eq 0 ]]; then
                [[ -n "$current_section" ]] || section "Preflight $name"
                fail "Preflight $name worker failed (exit $status)"
            fi
        fi
        # Attach unexpected process output to the worker's section so a startup error remains visible.
        if [[ -s "$LEDGER_DIR/$name.output" ]]; then
            details_pipe < "$LEDGER_DIR/$name.output"
        fi
        current_section=""
        # A single job can produce several sections, each with its own verdict and details.
        while IFS= read -r label; do
            _emit_header_once
            _emit_phase_if_changed "$(phase_for "$label")"
            _emit_section_row "$label"
        done < <(awk -F '\t' '$1=="SECTION" { print $2 }' "$LEDGER_DIR/$name.tsv" 2>/dev/null || true)
    done
}

run_preflight_workers
merge_preflight_workers
# Report failure to the shell or CI job after all sections have printed.
if [[ "$errors" -gt 0 ]]; then exit 1; fi
exit 0
