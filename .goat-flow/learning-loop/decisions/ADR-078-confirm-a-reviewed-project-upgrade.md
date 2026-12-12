# ADR-078: Confirm a reviewed project upgrade in the terminal, chat or dashboard

**Status:** Accepted
**Date:** 2026-12-12
**Supersedes:** [ADR-077](ADR-077-approve-a-project-upgrade-with-windows-hello.md)

## Context

The Windows Hello trial in ADR-077 showed that a coding agent can supply terminal input. It also recorded two accidental confirmations and a host that could not start the verifier. On 2026-12-12 the owner chose a short confirmation in the terminal or in chat across platforms and withdrew the Windows Hello requirement.

## Decision

Show one review for all enrolled agents. The owner may type Y in the CLI, answer a brief question from the coding agent or use the dashboard. The agent must summarize the changes, call out local edits that will be replaced and changes to protections, then wait for explicit agreement. Silence and cancellation leave the project alone.

Confirmation covers only the listed policy choices, shared settings and official replacements for that project and release. Bind it to the review and recheck the inputs under the install claims. When inputs change, show a fresh review and ask again. Ordinary install force flags and standalone hook Sync retain their existing scope.

The reviewed upgrade can add the exact credential rules when retiring the broad spelling under [ADR-065](ADR-065-content-shape-secret-denies.md). Plain install still requires separate reconciliation.

## Consequences

The CLI checks which changes were confirmed. It trusts a coding agent to ask and relay the answer faithfully. An agent can answer its own terminal prompt and can submit the review identifier itself. Neither action establishes the identity of the person answering. This trade-off removes the dependency on a verifier specific to one operating system.
