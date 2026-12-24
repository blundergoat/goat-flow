---
category: npm-publishing
last_reviewed: 2026-12-19
---

## Lesson: A profile query is not a publishing capability check

**Status:** active | **Created:** 2026-09-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Do not make account-profile access a prerequisite for publishing; test unavailable auxiliary endpoints before relying on them as preflight gates.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Use `npm whoami` to check login and let `npm publish` enforce package permissions and 2FA. Keep npm's diagnostic output visible: a failed lookup may mean unavailable service, not invalid credentials. Keep release checks and the tarball guard independent of account-profile access. Mocked CLI tests establish script control flow, not the registry's authentication contract.

**What happened:** The agent added a mandatory `npm profile get "two-factor auth"` check to `scripts/npm-publish.sh` (search: `verify_publish_auth`). The maintainer's login succeeded, but the profile query failed and the script exited before accepting a 2FA code. The initial test shim always returned a successful profile mode, so it concealed that dependency. The underlying registry error was hidden by stderr redirection; a later live diagnostic was blocked by DNS, so its cause remains unverified.

**Evidence:** `test/integration/npm-publish.test.ts` (search: `continues with interactive 2FA when login succeeds but profile access is unavailable`) reproduced `unable to verify npm account 2FA before the release check` with a successful login and a failed profile command. Removing the profile prerequisite made the same case pass. The adjacent `stops before the expensive gate when npm is not authenticated` case preserves the login gate.

## Lesson: OTP tests must exercise npm's configuration precedence

**Status:** active | **Created:** 2026-09-28 | **Evidence:** ACTUAL_MEASURED
**Severity:** CORRECTNESS
**Decision changed:** Verify credential configuration through npm's real parser instead of having a test shim read one assumed environment variable.
**Incident count:** 2
**Latest occurrence:** 2026-09-28
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Clear inherited OTP settings with `--otp=` for both browser login and publishing. A configured OTP can force npm's login into legacy authentication even when `--auth-type=web` is supplied. Exercise these choices with the real `npm config get auth-type otp` parser in an isolated fixture; keep actual login and publishing mocked. Check other behavior-changing settings through that parser too: the confirmed publish must pass `--dry-run=false` to override inherited preview settings.

**What happened:** The agent's publish tests read only `NPM_CONFIG_OTP`, concealing how npm merges configuration. Local probes with npm 10.9.4 showed that reversing the uppercase and lowercase environment assignments changed the selected OTP. Empty environment values were ignored. The script also left inherited OTP settings intact when the user pressed Enter for npm's own prompt.

**Evidence:** `test/integration/npm-publish.test.ts` (search: `overrides stale OTP settings with`) resolves the effective OTP through real npm configuration in a temporary workspace. The original empty-response case failed until `scripts/npm-publish.sh` (search: `npm publish --otp=`) cleared it explicitly. When the custom code prompt was removed, the fresh-code and empty-response cases were replaced by a browser-authentication case. It verifies that inherited uppercase, lowercase, and file settings leave login in web mode and publishing without a supplied OTP.

**Recurrence 2026-09-28:** A follow-up review found that the test shim recognized only the explicit `--dry-run` argument, concealing inherited preview settings. `test/integration/npm-publish.test.ts` (search: `performs the confirmed publish despite inherited dry-run settings`) used npm's parser and observed `publish-dry-run:true` on the final command while the script reported success. Passing `--dry-run=false` made that same case resolve false. The package preview remains a dry run; no live publish was performed.

## Lesson: Let npm handle passkey verification in its browser flow

**Status:** active | **Created:** 2026-09-28 | **Evidence:** OBSERVED
**Decision changed:** Check the provider's current authentication flow before adding credential prompts; use npm's browser login and native publish challenge for passkey users.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** Use `npm login --auth-type=web --otp= --browser=false` before release checks and keep `npm publish --otp= --browser=false` attached to the terminal so npm can print its challenge link. Do not ask passkey users to supply an authenticator or recovery code. Preserve npm's error output and distinguish cancelled browser authentication from an account security hold when explaining retries. Script tests prove the handoff and config precedence, not successful registry authentication.

**What happened:** The agent added a generic 2FA-code prompt to `scripts/npm-publish.sh` (search: `verify_publish_auth`) and offered fresh-code retries after any publish failure. The maintainer reported that npm only offered passkey setup, that they tried a recovery code while following the code prompt, and that publishing returned a temporary account suspension. The exact recovery action and hold start time were not verified. [npm's recovery documentation](https://docs.npmjs.com/recovering-your-2fa-enabled-account/) describes a 72-hour publishing hold after recovery-code login; it does not establish that submitting a code to the script caused this hold.

**Evidence:** `scripts/npm-publish.sh` (search: `npm login --auth-type=web --otp=`) now delegates login to npm and has no custom code collector. `test/integration/npm-publish.test.ts` (search: `continues with interactive 2FA when login succeeds but profile access is unavailable`) completes the mocked flow using only the authentication choice and publish confirmation. The `stops before the expensive gate when browser login is cancelled` case verifies that failed login prevents release checks. No live passkey login or publish was exercised.

## Lesson: Test setup failures at the shell function's call site

**Status:** active | **Created:** 2026-09-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Test the failure through its actual shell caller before relying on `set -e` to stop publishing or verification.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-12-19
**Severity:** CORRECTNESS

**Prevention:** A shell function invoked as an `if` condition does not stop at intermediate failures under `set -e`. Call credential setup directly when its failures must terminate the script, or handle every failing operation explicitly. Test failed temporary-file creation and ensure no authentication or publish command follows it.

**What happened:** The agent reviewed `scripts/npm-publish.sh` (search: `configure_token_from_env`) without testing filesystem failures. Its caller used `if configure_token_from_env`, so a failed `mktemp` did not stop the function. It continued through failed config writes, reported the token as selected, and reached publishing with a different or missing credential config.

**Evidence:** `test/integration/npm-publish.test.ts` (search: `stops before authentication when temporary token config creation fails`) injected a failing `mktemp`. The original script completed the mocked publish with status 0. Calling setup directly made the same test exit 1 before `npm whoami`, release checks, or publishing. The existing `accepts one bypass token without asking for an OTP` case also verifies npm's selected config path and removal of the temporary config after success.

**Recurrence 2026-12-19:** A Gruff move replay failed an ordering assertion. Bash still ran the final file comparison and returned zero because the subshell was on the left of `||`. Run each check separately or chain required steps with `&&` before capturing the status. The ordering case now runs in `test/integration/gruff-code-quality-contract.test.ts` (search: `keeps a separate edit at the old path in order`).

## Lesson: Mock identifiers must not contain the secrets a leak assertion searches for

**Status:** active | **Created:** 2026-10-03 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before adding a mock value to a suite that asserts secrets never reach output, check it against those assertion patterns; prefer letters-only fixture IDs.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Run the existing no-leak assertions against every new string the script prints. A hex commit hash such as `0123456789abcdef...` contains the fixture OTP `123456`, and `9876543210` contains `654321`.

**What happened:** The CI fast path added to `scripts/npm-publish.sh` (search: `ci_verified_head`) prints an abbreviated commit hash. The agent's mock HEAD was `0123456789abcdef0123456789abcdef01234567`, so the new `Running the full gate: CI for 01234567` line matched `/123456|654321/u`. Three tests that check 2FA codes never reach output failed, although no code leaked.

**Evidence:** `test/integration/npm-publish.test.ts` (search: `MOCK_HEAD =`) failed 3 of 14 cases with `The input was expected to not match the regular expression /123456|654321/u`. A letters-only mock hash made all 14 pass without changing the script.

## Lesson: Make npm print its authentication links instead of opening a browser

**Status:** active | **Created:** 2026-10-11 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Pass `--browser=false` to every npm command that can start a web login or 2FA challenge; read a CLI opener's platform branches before relying on its browser hand-off.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** `npm login --auth-type=web --otp= --browser=false` and `npm publish --otp= --browser=false` make npm print `Login at:` or `Authenticate your account at:` with the URL and poll for completion; the maintainer opens the printed URL in any browser. Resolve `browser` through `npm config get` in the test shim so the flag is proven on both commands. Keep one code path: a printed link works on every platform, so no `BROWSER` or `wslview` detection is needed.

**What happened:** The 1.18.0 release run of `scripts/npm-publish.sh` (search: `npm login --auth-type=web`) in WSL2 printed npm's login URL, waited for ENTER, then failed with `npm error Set the BROWSER environment variable to your desired browser.` In npm 10.9.4, `@npmcli/promise-spawn`'s `open()` rejects on a `microsoft` kernel release when `BROWSER` is unset, before trying any command, and npm's open-url helper falls back to printing only on exit code 127. The publish 2FA challenge uses the same opener through `otplease`. `wslview` was not installed.

**Evidence:** A scratch harness calling npm's own `openUrl` with `browser=null` reproduced the exact rejection; with `browser=false`, `openUrlPrompt` printed `Login at:` plus the URL and returned without prompting. `test/integration/npm-publish.test.ts` (search: `publish-browser:false`) resolves `browser=false` on the login command and on both confirmed publish attempts through real npm config. No live login or publish was exercised.
