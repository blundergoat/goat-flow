---
goat-flow-reference-version: "1.22.0"
---
# Security Regression Testing

Use this when a verified security finding needs a proof-of-fix test, when the user asks for one after a fix, or when the user asks for security scanning in CI. The test proves the control, not an exploit: it shows that the system refuses what it must refuse and still allows what it must allow.

## Availability Check

This is a documentary reference, not a runnable tool. It shapes a test in the project's own framework, so no CLI probe applies. Before writing a regression test, confirm three facts from the project. For CI scanning alone, skip them and follow [Opt-in CI checks](#opt-in-ci-checks).

1. The finding is verified: `CONFIRMED`, with a code or configuration anchor read in this session. A `PROBABLE` lead, or a scanner lead nobody has checked, gets no regression test yet; record the missing check instead.
2. The user separately asked for a fix or a test. A security assessment stays report-only, and its proof-of-fix field names the test to write.
3. A project test runner can reach the boundary. Find it from the project's own scripts and existing tests. If none can, record `HUMAN-PENDING: <manual check>` as the proof-of-fix and name the missing test level.

## Project Authority

Project test conventions and security policy govern the framework, fixture style, test placement and the roles and tenants the suite already models. When no project convention answers a point, use this playbook's defaults. Explicit current instructions and the authoritative project hierarchy stay higher. Project conventions cannot override safety, accepted architecture, verified facts, evidence requirements or verification gates.

## Boundary

- goat-security owns the finding, its severity and whether a fix is in scope. `test-selection.md` owns whether a test earns its place, the level choice and the disposition record. This playbook owns what makes a security test trustworthy.
- Write the test only when the user separately asks for a fix or a test.
- Never use a real credential, customer record, production endpoint or live third-party service. Use synthetic users, tenants, tokens and payloads that the test creates and removes.
- A missing scanner lead is not a regression test. A scan shows that one pattern no longer matches; the test shows that the behaviour is right. Run both when a scanner found the issue.
- For an exposed credential, follow the [Gitleaks proof of fix](./gitleaks.md#proof-of-fix). Record owner confirmation of retirement and consumer health separately. A passing test proves neither.

## Workflow

1. **Name the invariant.** Write one sentence: who must be refused what, and who must still be allowed. Take it from the finding's entry→sink path or requirement gap. Done when the sentence names the actor, action, resource and expected outcome for both cases.
2. **Apply the value gate.** Load `test-selection.md` and answer its four questions for this test. A verified finding usually supplies the regression and the impact. Overlap still needs a search, because a test at another level may already cover the boundary.
3. **Choose the cheapest trustworthy level.** Use the lowest level that reaches the real enforcement point without replacing it with a test double:
   - a unit test, when the check lives in one function or policy object and the test calls the real check;
   - an integration or request-level test, when the check depends on routing, middleware, the session, the database query or a framework protection such as CSRF validation;
   - a browser test, only when the boundary needs the full workflow, such as a check that exists only across a redirect or in rendered output.

   A test that mocks the authorization check proves nothing about it.
4. **Build synthetic actors.** For an authorization or tenancy finding, create distinct roles and tenants: the resource's owner, a user of another tenant, and, when roles matter, a lower-privilege user of the same tenant. Give each its own identifiers, so a test cannot pass because two actors share one.
5. **Assert the permitted outcome and the denied outcome.**
   - The permitted actor succeeds, so the fix did not just switch the feature off.
   - The denied actor gets the project's usual refusal, such as 403, or 404 where the project hides that a resource exists.
   - After the denied request, read the state back and confirm that protected state is unchanged. The refused action must have no effect: no record written, updated or deleted, no message queued and no file written. A log entry, audit record or alert that says the request was denied is allowed. One that claims success fails the test.

   For an input-handling finding, the denied case is the hostile input the finding names, and the permitted case is a valid input of the same shape.
6. **Prove it fails first.** Run the test before applying the fix. Confirm it fails on the vulnerable code for the expected reason and keep the failing line. If the fix is already in place, leave it intact. Use an isolated, authorised copy of the earlier code or record that the failing run is unverified. Never stash, reset or check out files to recreate the failure. Run the same test on the fixed code.
7. **Keep the test safe to share.** Everyone who runs the suite reads its names, fixtures and failure messages. Where a secret-shaped value is needed, use inert text such as `CANARY-not-a-secret`. Never print a response body that could carry personal data.

## Opt-in CI checks

Propose a CI scan only when the user asks for one, and edit a workflow file only with their approval. Start report-only: the job publishes how many leads it found and never blocks a merge because of one. Blocking merges is a separate decision for the project's owner, after someone has reviewed the existing leads.

- **Least privilege.** Give the job a read-only token and no secrets. Uploading results or commenting on a pull request needs write access, so offer each as its own choice.
- **Fixed versions.** Pin every action to a full commit SHA, the scanner to one exact version with its checksum, and the rules to a file or digest the project controls. The job never fetches the newest of any of them.
- **Trusted configuration.** Take the workflow, scanner settings, rules and allowlists from the trusted branch. A change that can edit them can switch off its own check.
- **Untrusted pull requests.** Treat code from a fork as data: scan it in a job with no secrets and no write access, and run nothing from it. Never check it out in a job started by a privileged event, such as GitHub's `pull_request_target`.
- **Three outcomes.** A complete scan without leads passes. A complete scan with leads also passes while the job is report-only, and shows the number. A scan that failed, stopped early or cannot be read fails the job, because a broken check is not a clean scan.
- **Approval.** Never approve a goat-flow scan from CI. A preview digest records what a person agreed to, so a job that copies it into the run approves itself. Run the project's own pinned scanner, then read its JSON with the import command in [`semgrep.md`](./semgrep.md) or [`gitleaks.md`](./gitleaks.md). That result stays `UNVERIFIED`.

A CI scan finds patterns. It never replaces the proof-of-fix test.

## Result semantics

For each behaviour, record its acceptance criteria and keep these results separate.

- **Local test** Record the tested revision and enforcement point. For each access decision, identify the authenticated principal, active tenant, action and actual resource. Flag any missing details. Preserve the permitted, denied and unchanged-state results for that scope.
- **Deployment** Ask the release owner for the deployed revision or artifact and the affected environment. A passing local test cannot establish what shipped.
- **Scoped retest** Check the owner’s results for the original conditions on that deployment against the same criteria. Include the permitted outcome and verify the refused action had no unintended effects. Leave untested behaviours unverified, including related background work.

Missing deployment or retest evidence leaves the deployed fix open. Request sanitised results from the owner. This guide authorises no live checks.

| Result | Meaning |
|---|---|
| Fails before the fix, passes after, and the permitted case passes both times | The proof-of-fix is recorded, and the finding can be reported fixed at this level |
| Passes before the fix | A test can reach the vulnerable path and still miss the defect because of a weak assertion or an unsuitable fixture. Correct the test and rerun it. Do not report the finding fixed |
| Fails after the fix | The fix is incomplete, or the test encodes the wrong expectation. Return to the finding |
| The permitted case fails after the fix | The fix over-blocks and needs another change before it ships |

## Verification Gate

Before reporting a local fix, check the following. For a deployed fix, also verify the deployment and scoped retest above.

1. The finding was verified before the test was written, and the user asked for the fix or the test.
2. The test uses synthetic actors and data only, with distinct identifiers for each role and tenant.
3. It asserts the permitted outcome, the denied outcome, unchanged protected state and no side effect other than an accurate denial record or alert.
4. The literal failing result on the vulnerable code and the passing result after the fix both come from this session.
5. The `test-selection.md` record names the level and why a cheaper level could not prove the control.

## Troubleshooting

| Symptom | Cause and next step |
|---|---|
| The test passes on the vulnerable code | Check that the test calls the real enforcement point, the fixture triggers the defect and the assertion detects the wrong outcome |
| Two tenants are expensive to set up | Use the project's existing factories. A request-level test with two seeded tenants is still cheaper than a browser test |
| The refusal differs between environments | Assert the project's documented refusal and that no data came back, not one exact message |
| The fix needs a change the user did not ask for | Stop and report it. This playbook never widens a fix |

## Related References

- `test-selection.md`: the value gate, level choice and disposition record.
- `semgrep.md` and `gitleaks.md`: scanning again after a fix, which complements this test and never replaces it.
- `passive-runtime-evidence.md`: reading captures the owner already produced.
- goat-security's `identity-and-data.md` reference: the authorization, session and tenant checks worth testing.
