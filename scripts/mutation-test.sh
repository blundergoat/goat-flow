#!/usr/bin/env bash
# Use mutation-test.sh to see whether your tests catch deliberate changes in the selected source files.
#
# Purpose:
#   Runs targeted StrykerJS mutation testing outside the normal preflight gate.
#
# Usage:
#   bash scripts/mutation-test.sh <mutate-glob> [<mutate-glob> ...] [--tests <test-glob> ...] [-- <stryker-arg> ...]
#   bash scripts/mutation-test.sh
#
# Examples:
#   bash scripts/mutation-test.sh 'src/cli/audit/check-goat-flow.ts'
#   bash scripts/mutation-test.sh 'src/cli/audit/**/*.ts' -- --dryRunOnly
#   bash scripts/mutation-test.sh 'src/cli/learning-loop-index/**/*.ts' --tests 'test/unit/learning-loop-index.test.ts'
#   bash scripts/mutation-test.sh  # opens an interactive target menu
#
# Test selection:
#   Every mutant re-runs the whole test command, so suite size sets campaign cost directly. Passing
#   --tests (repeatable) narrows the run to the tests that cover the mutated files, which is the
#   difference between a campaign measured in minutes and one measured in hours. Without --tests the
#   full mutation-safe suite runs, which is thorough but costs minutes per mutant.
#
# Exit:
#   Stryker's exit code.
#
# Requirements:
#   - node, npm
#   - local StrykerJS install, or npx network access to download @stryker-mutator/core
#   - Node with --test-skip-pattern for the full suite or files containing excluded cases

set -euo pipefail

ROOT_DIR="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT_DIR" || exit 1

# Show the chosen targets and report location before Stryker starts.
info() { echo "INFO: $1"; }
# Stop before running mutants when a selection or tool is unusable.
fail() { echo "ERROR: $1" >&2; exit 1; }

# The full suite skips tests that need a clean checkout or build output. Keep each exclusion with its reason when splitting test files.
UNSAFE_TEST_PATHS=(
    # Auditing the copied project would check code that Stryker has already changed.
    'test/integration/audit-drift*.test.ts'
    # Require a built dist/dashboard, which the sandbox omits along with the rest of dist.
    'test/integration/dashboard-*.test.ts'
    'test/integration/hook-interface-outcomes.test.ts'
    # Packs an npm tarball from the project root, so it would ship instrumented source.
    'test/integration/packaged-hook-install.test.ts'
    # Packs and launches dist/cli/cli.js, which the sandbox omits.
    'test/integration/security-packaged-consumer.test.ts'
    # Asserts process-wide constraint isolation that concurrent mutant runners break.
    'test/integration/quality-constraint-isolation.test.ts'
)

# Skip individual cases that need the live checkout or its build output so an incomplete sandbox cannot make a mutant look caught.
UNSAFE_TEST_CASES=(
    # Audit the live repository, which needs gitignored local state the sandbox never copies.
    'zero-entry fresh install'
    'passes on this repo'
    'reports version skew without older-template agent or drift findings'
    # Read build output under dist/, which the sandbox omits.
    'main-module guard via symlink'
    'gives goat-security distinct quick and full reporting contracts'
    # Reads uninstrumented source bytes, which every mutant changes by definition.
    'keeps the minimum corpus source-grounded and structurally deterministic'
)

# Build one Node test-name filter so excluded cases stay out of every mutant run.
join_unsafe_test_cases() {
    local IFS='|'
    printf '%s' "${UNSAFE_TEST_CASES[*]}"
}

SKIP_PATTERN="$(join_unsafe_test_cases)"

# Print the usage text from line three onward for --help or a noninteractive run without targets.
usage() {
    sed -n '3,${/^[^#]/q;p;}' "$0" | sed 's/^# \{0,1\}//'
}

# Offer source files, globs and CLI areas when the developer starts the script without a target.
menu() {
    cat <<'MENU'
Mutation test targets
  1) Single source file
  2) Custom glob
  3) Full CLI                  src/cli/**/*.ts
  4) Audit engine              src/cli/audit/**/*.ts
  5) Harness checks            src/cli/audit/harness/**/*.ts
  6) CLI facts                 src/cli/facts/**/*.ts
  7) Dashboard server          src/cli/server/**/*.ts
  8) Quality engine            src/cli/quality/**/*.ts
  q) Quit
MENU
}

# Read a custom path or glob before offering a choice of tests.
read_required() {
    local prompt=$1
    local value=""

    read -r -p "$prompt" value
    # An empty answer leaves Stryker without a target, so stop at the prompt.
    [[ -n "$value" ]] || fail "No value entered"
    printf '%s\n' "$value"
}

# Let the developer choose what to change and which tests to rerun for each mutation.
choose_mutation_target() {
    local choice=""
    local target=""

    # A redirected run cannot answer the menu, so show how to supply a target on the command line.
    if [[ ! -t 0 ]]; then
        usage
        fail "Pass at least one mutate glob, or run without arguments in an interactive terminal."
    fi

    menu
    read -r -p "Choose target: " choice

    case "$choice" in
        1)
            target=$(read_required "Source file: ")
            mutate_patterns+=("$target")
            ;;
        2)
            target=$(read_required "Mutate glob: ")
            mutate_patterns+=("$target")
            ;;
        3)
            mutate_patterns+=("src/cli/**/*.ts")
            ;;
        4)
            mutate_patterns+=("src/cli/audit/**/*.ts")
            ;;
        5)
            mutate_patterns+=("src/cli/audit/harness/**/*.ts")
            ;;
        6)
            mutate_patterns+=("src/cli/facts/**/*.ts")
            ;;
        7)
            mutate_patterns+=("src/cli/server/**/*.ts")
            ;;
        8)
            mutate_patterns+=("src/cli/quality/**/*.ts")
            ;;
        q|Q)
            echo "No mutation test selected."
            exit 0
            ;;
        *)
            fail "Unknown menu option: $choice"
            ;;
    esac

    local -a chosen_tests=()
    read -r -a chosen_tests -p "Covering test files, space separated (Enter = full mutation-safe suite): "
    # Pressing Enter leaves any earlier --tests choices in place. With no choices, Stryker runs the full mutation-safe suite.
    if [[ ${#chosen_tests[@]} -gt 0 ]]; then
        test_patterns+=("${chosen_tests[@]}")
    fi
}

# Resolve the requested tests before starting Stryker so a typo cannot leave every mutant untested.
resolve_test_files() {
    local pattern
    local -a matches=()
    local -a collected=()

    # Check every requested pattern separately so one valid selection cannot hide another that matched nothing.
    for pattern in "${test_patterns[@]}"; do
        mapfile -t matches < <(find test -name '*.test.ts' -path "$pattern" | sort)
        # Point to the unmatched pattern while the developer can still correct the command.
        [[ ${#matches[@]} -gt 0 ]] || fail "No test files match --tests pattern: $pattern"
        collected+=("${matches[@]}")
    done

    # Overlapping patterns must run each test file only once per mutant.
    mapfile -t test_files < <(printf '%s\n' "${collected[@]}" | sort -u)
}

# Build the test command Stryker runs in each sandbox when the developer leaves the test selection blank.
full_suite_selection() {
    local expression=""
    local path

    # Exclude paths whose tests depend on files the sandbox omits or alters.
    for path in "${UNSAFE_TEST_PATHS[@]}"; do
        expression+=" ! -path '$path'"
    done

    printf "\$(find test -name '*.test.ts'%s | sort)" "$expression"
}

mutate_patterns=()
test_patterns=()
test_files=()
stryker_args=()

# Keep source targets and test selections separate, then pass everything after -- to Stryker.
while [[ $# -gt 0 ]]; do
    case "$1" in
        -h|--help)
            usage
            exit 0
            ;;
        --tests)
            # Reject an incomplete selection before Stryker can fall back to the full suite.
            [[ $# -ge 2 ]] || fail "--tests needs a test file or glob"
            test_patterns+=("$2")
            shift 2
            ;;
        --)
            shift
            stryker_args=("$@")
            break
            ;;
        *)
            mutate_patterns+=("$1")
            shift
            ;;
    esac
done

# For example, starting the script with only --tests still leaves the source target to choose.
if [[ ${#mutate_patterns[@]} -eq 0 ]]; then
    choose_mutation_target
fi

# A focused run lists the selected files. Without --tests, each mutant gets the full filtered suite.
if [[ ${#test_patterns[@]} -gt 0 ]]; then
    resolve_test_files
    test_selection="${test_files[*]}"
    selection_label="focused (${#test_files[@]} test file(s))"
else
    test_selection="$(full_suite_selection)"
    selection_label="full mutation-safe suite"
fi

# Node 20.12 can run a focused selection without a filter.
test_filter=""
# When Node supports the filter, apply the same exclusions to both full and focused runs.
if node --test-skip-pattern=probe --version >/dev/null 2>&1; then
    test_filter="--test-skip-pattern \"$SKIP_PATTERN\""
# An older Node must stop if the run needs any of the named exclusions.
elif [[ ${#test_files[@]} -eq 0 ]] || grep -Eq "$SKIP_PATTERN" "${test_files[@]}"; then
    fail "This selection needs Node with --test-skip-pattern. Use Node 22 or narrow --tests to files without excluded cases."
fi
test_command="node --import tsx --test --test-concurrency=8 $test_filter $test_selection"

# Use the project's installed Stryker version when available.
if [[ -x node_modules/.bin/stryker ]]; then
    stryker_command=(node_modules/.bin/stryker)
# Without a local install, npx may need network access to start the run.
elif command -v npx >/dev/null 2>&1; then
    stryker_command=(npx --yes -p @stryker-mutator/core stryker)
else
    fail "StrykerJS not found. Install it locally or make npx available."
fi

config_dir="_temp/stryker"
report_file="_temp/mutation/index.html"
mkdir -p "$config_dir" "_temp/mutation"
config_file=$(mktemp "$config_dir/stryker.config.XXXXXX.json")
trap 'rm -f "$config_file"' EXIT

node - "$config_file" "$test_command" "${mutate_patterns[@]}" <<'NODE'
const fs = require("node:fs");

const [configFile, testCommand, ...mutate] = process.argv.slice(2);
const config = {
  mutate,
  testRunner: "command",
  commandRunner: {
    command: testCommand,
  },
  coverageAnalysis: "off",
  reporters: ["clear-text", "progress", "html"],
  htmlReporter: {
    fileName: "_temp/mutation/index.html",
  },
  tempDirName: "_temp/stryker-tmp",
  ignorePatterns: [
    ".git",
    // Local run output is gitignored, but the tracked README/keep files under it are part of the
    // repository contract that several suites assert, so each tracked path is re-included by name.
    "/.goat-flow/logs/**",
    "!/.goat-flow/logs/",
    "!/.goat-flow/logs/critiques/",
    "!/.goat-flow/logs/critiques/README.md",
    "!/.goat-flow/logs/events/",
    "!/.goat-flow/logs/events/README.md",
    "!/.goat-flow/logs/quality/",
    "!/.goat-flow/logs/quality/README.md",
    "!/.goat-flow/logs/review/",
    "!/.goat-flow/logs/review/README.md",
    "!/.goat-flow/logs/security/",
    "!/.goat-flow/logs/security/README.md",
    "!/.goat-flow/logs/sessions/",
    "!/.goat-flow/logs/sessions/.gitkeep",
    "!/.goat-flow/logs/sessions/README.md",
    "/.goat-flow/scratchpad/**",
    "!/.goat-flow/scratchpad/",
    "!/.goat-flow/scratchpad/.gitignore",
    "!/.goat-flow/scratchpad/README.md",
    "/.goat-flow/plans/**",
    "!/.goat-flow/plans/",
    "!/.goat-flow/plans/.gitignore",
    "!/.goat-flow/plans/README.md",
    "_temp",
    "coverage",
    "dist",
    "node_modules",
  ],
};

fs.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
NODE

info "Mutation targets:"
# Show which files or globs Stryker will change inside its sandbox.
for pattern in "${mutate_patterns[@]}"; do
    info "  $pattern"
done
info "Test selection: $selection_label"
# List the resolved files for a focused run. The full suite resolves its own list inside each sandbox.
for path in ${test_files[@]+"${test_files[@]}"}; do
    info "  $path"
done
info "HTML report target: $report_file"

"${stryker_command[@]}" run "${stryker_args[@]}" "$config_file"
