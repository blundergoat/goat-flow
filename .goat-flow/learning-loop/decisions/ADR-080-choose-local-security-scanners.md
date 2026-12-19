# ADR-080: Support Semgrep and Gitleaks locally and leave Trivy to project CI

**Status:** Accepted
**Date:** 2026-12-16

## Decision

goat-flow supports two optional local scanners. Semgrep CE checks source code against rules shipped with goat-flow. Gitleaks checks files or Git history for exposed credentials using its built-in rules. Users choose which tools to install. Installing or upgrading goat-flow installs neither scanner.

Projects that want Trivy can run it in their own CI. The project chooses the version, controls when the advisory database refreshes and decides which results affect its builds. The goat-flow CLI and installed skills provide no Trivy integration.

## Context

[ADR-079](ADR-079-contain-local-security-scanners.md) requires approved local scans to run offline. A Semgrep preview identifies the packaged rules by digest (`src/cli/security/semgrep-adapter.ts`, search: `loadTrustedRules`). A Gitleaks preview identifies its built-in rules by the program digest (`src/cli/security/gitleaks-preview.ts`, search: `gitleaks-built-in`). Neither requires a separate database refresh.

Trivy can check configuration with built-in rules. Its dependency checks also need a current advisory database. An offline run can miss advisories published since the last refresh. Including those checks would leave each developer responsible for keeping a local copy current and goat-flow responsible for explaining gaps in coverage.

## Consequences

Developers can use both supported scanners without maintaining a local advisory database. Teams that choose Trivy can manage that recurring work once in CI. They review those results in their own tooling. A local goat-flow scanner report alone says nothing about dependency advisories or infrastructure configuration.

The packaged CLI exposes the supported scanners through `security tools` (`src/cli/security-command.ts`, search: `showTools`). The installed-package test checks that list in `test/integration/security-packaged-consumer.test.ts` (search: `scanners.map`).
