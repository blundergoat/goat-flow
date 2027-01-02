---
goat-flow-reference-version: "1.22.0"
---
# Observability

Use this when instrumenting application code with logs, metrics or trace context - i.e. adding signals that humans and dashboards will consume to answer *what happened, where, and why does it matter?*. Covers severity discipline, structured fields, naming, cardinality budget, sensitive-data rules, and the log-vs-metric decision.

This playbook is OpenTelemetry-shaped - instrument kinds, severity numbers, semantic attribute names, and trace correlation rules all follow the OTel data model - but the discipline applies to any backend that ingests structured logs and metrics.

> **Illustrative examples below define shape only; they are not incident evidence.**

## Availability Check

This is a discipline reference, not a runnable tool. Load it when:

- Adding the first log or metric to a new service, worker, job, or endpoint.
- Reviewing a diff that adds or changes instrumentation.
- A postmortem reveals an instrumentation gap (logs missing context, metric explosion, severity confusion, broken trace correlation).
- A dashboard query, alert rule, or trace lookup keeps returning unusable signal.

No CLI check applies; correctness is verified at review time using the **Verification Gate** below, not by running a command.

## Project Authority

Project observability standards govern signal vocabulary, namespaces, field names, severity mappings, and cardinality limits. Without a designated project convention, these generic examples are the fallback. Explicit current instructions and accepted architecture remain authoritative. Project patterns and playbook defaults cannot override safety, verified facts, evidence requirements, or verification gates.

## Intent

A coding agent adds instrumentation so a future operator can answer a concrete operational question without reopening the code: what happened, where, who or what was affected, and what action is expected. If a log or metric has no named consumer - dashboard, alert, runbook, incident query, or debugging workflow - do not add it.

## Boundary

| Concern | In this playbook | Lives elsewhere |
|---|---|---|
| What to emit, at what severity, with what fields | yes | - |
| Metric and attribute naming, units, cardinality | yes | - |
| Log vs metric vs trace decision | yes | - |
| Distributed trace context propagation (W3C traceparent, baggage) | brief - see "Trace correlation" | OTel SDK + transport docs |
| Sampling policy (head, tail, ratio) | no | OTel sampler docs + service-level decision |
| Backend storage, retention, alert routing | no | operations runbook |
| Profiling (CPU, memory, allocations) | no | profiler tooling for the runtime |

If the task is sampling or propagation, this playbook only frames the requirement; the implementation lives in the SDK docs.

## What a Good Log Looks Like

A good log answers *what happened, where, and why it matters* without forcing the reader to cross-reference another system. Three properties:

1. **Structured.** Variable data lives in attributes, not interpolated into the message. The message is a stable, searchable label; attributes carry the specifics.
2. **Contextual.** Carries enough identifying fields (entity IDs, operation, outcome) to be actionable on its own.
3. **Severity-honest.** Severity reflects who needs to act and how soon, not the author's emotional reaction.

### Structured fields, not interpolated strings

Bad (pseudocode):

```
logger.error("Failed to process payment for order " + orderId
             + " by user " + userId + ": " + exception.message)
```

Good (pseudocode):

```
logger.error("Payment processing failed", {
    order_id:        orderId,
    user_id:         userId,
    payment_gateway: gateway,
    amount_cents:    amountCents,
    currency:        currency,
    "exception.type": typeName(exception),
    error_code:      classify(exception),
})
```

The message stays constant across thousands of failures; the attributes vary. A single log query can now group every payment failure and break it down by gateway, currency, or error class.

Raw exception messages require an approved, sanitized storage path; prefer stable type and code fields because vendor text can contain secrets, identifiers, or unbounded cardinality. For an unexpected failure, also log the stack trace (`exception.stacktrace`) without its message line, or the step that failed. A type and a code alone rarely show where a job broke.

Identifier fields such as `user_id`, `account_id`, and `order_id` mean opaque internal IDs. Do not use emails, names, external account numbers, or other personal identifiers as stand-ins for IDs unless the service's logging policy explicitly allows that storage path.

### Trace correlation

When a log is emitted inside an active span through an OTel-aware logger, the SDK attaches `trace_id`, `span_id`, and `trace_flags` to the log record. This is what makes a log reachable from a trace and a trace reachable from a log. Consequences:

- **Start or continue one span at the work-unit boundary.** A job or schedule with no valid upstream context starts a root span. A consumer processing one message may continue the extracted context; batch, fan-in, or asynchronous consumers commonly start a processing span and link the applicable message creation contexts. Follow the current messaging semantic convention rather than forcing every consumer into one parent shape.
- **Long-running operations should emit logs inside the same span** rather than opening a fresh span per log. Many short, unrelated spans destroy the trace.
- **Plain stdout loggers that bypass the OTel logs pipeline** will not get correlation for free. Add the IDs once in the logger's setup, through its OpenTelemetry instrumentation, a mixin or a formatter, not at each call.

### Enough context to act on the log alone

State the operation, outcome and next action. Include only the approved identifiers needed to locate the affected work.

## Severity Contract

Severity is a filtering contract - downstream alert rules, dashboard panels, and on-call paging depend on it. Pick deliberately, not by feel.

| Level | OTel severity | Use for | Do not use for |
|---|---|---|---|
| `TRACE` | 1–4 | Step-by-step execution detail during local debugging | Anywhere outside an explicit debugging session |
| `DEBUG` | 5–8 | Internal state to aid diagnosis when a flag is on | Anything kept on by default in production |
| `INFO` | 9–12 | Normal operational events (startup, work-unit complete, config loaded) | Per-iteration loop output, hot-path traces |
| `WARN` | 13–16 | Unexpected-but-recovered; deprecated path used; fallback triggered; degraded mode entered | Routine success; user-caused validation failures |
| `ERROR` | 17–20 | A specific operation failed and warrants follow-up | Expected validation outcomes; retries that succeeded |
| `FATAL` | 21–24 | Component failure affecting many operations; process exit imminent | A single failed request or job |

Two failure modes to watch for:

Expected validation normally needs no log or `INFO` only when it is a useful lifecycle event. An unexpected condition that recovers through fallback or degradation belongs at `WARN`; do not relabel routine user input as a warning.

- **Over-logging at INFO and ERROR.** If a log always fires and always reads the same, it carries no information - remove it or move it to DEBUG behind a flag.
- **Under-logging at WARN.** Warnings are the early signal: degraded behaviour that hasn't yet failed. A service that emits only INFO and ERROR is blind to drift.

## Log vs Metric

> **Measure over time → metric. Diagnose a specific event → log. Mark a moment inside a trace → a log written while the span is active.**

| Need | Signal | Why |
|---|---|---|
| Alert on a rate, drive autoscaling, build a dashboard panel | Metric | Aggregable across instances without scanning raw data |
| Investigate one failed request, job or transaction | Log | Correlate the outcome with an approved identifier |
| Mark a moment inside an active trace (`retry`, `cache_miss`, `fallback_used`), or record an exception | Log written while the span is active | An OTel-aware logger adds the span's IDs, so the log shows up with the trace. OpenTelemetry advises this for new code instead of span events. Existing span events keep working, so there is no rush to change them |
| Capture a high-cardinality dimension (request ID, user ID, query hash) | Log or span attribute if permitted | Metric labels would multiply the time-series count |
| Report a count, duration, size, or in-flight gauge | Metric | Metrics aggregate observations per stream. Storage depends on label combinations, resolution, retention, and histogram buckets |

### The canonical pattern: emit both

Failures usually want **both** a log (the detail) and a metric (the rate):

```
logger.error("Payment processing failed", {
    order_id:        orderId,
    payment_gateway: gateway,
    "exception.type": typeName(exception),
    error_code:      classify(exception),
})

meter.counter("svc.payment.failures").add(1, {
    gateway: gateway,         // low cardinality: a handful of gateways
    reason:  classify(exception), // low cardinality: enumerated reasons
})
```

The log answers "why did *this* payment fail"; the counter answers "what is the failure rate by gateway right now". Neither replaces the other.

## Naming Conventions

### Metric names

Structure: `<namespace>.<domain>.<subject>.<measurement>`

Examples using the generic `svc.` namespace include `svc.payment.failures`, `svc.session.active`, `svc.api.request.duration`, and `svc.messenger.queue.depth`.

Rules:

- Use lowercase names. Separate namespaces with dots and join words within a component with underscores.
- The leading namespace marks metrics as application-owned. Use `svc.` as a generic default, or replace it with your service or org prefix (for example, `billing.` or `acme.`) so app-owned metrics do not collide with infrastructure or third-party signals.
- A project playbook or coding standard may define its own namespaces, metric prefixes or label conventions. These override the generic examples here.
- **Encode variable dimensions as labels, not in the name.** `svc.payment.failures` with `gateway=stripe` - never `svc.payment.stripe.failures`.

### Instrument type and suffix

| Instrument | Suffix convention | Example |
|---|---|---|
| Counter (monotonic) | End with a plural noun for discrete counts. For other counters, name the measured quantity | `svc.payment.failures`, `svc.sms.sent.messages` |
| Gauge (recorded value or observable callback) | `.current` or descriptive noun | `svc.worker.thread.current`, `svc.queue.depth` |
| Histogram (distribution) | `.duration`, `.size` | `svc.api.request.duration`, `svc.upload.size` |
| UpDownCounter (signed delta) | Singular subject with `.count` or a state word | `svc.session.count`, `svc.session.active` |

### Units

Always declare the unit on the instrument. Duration histograms use seconds (`s`); byte sizes use `By`; counts use singular annotations such as `{request}` or `{thread}`. Use UCUM where possible. Unit mismatches between dashboards and instruments are a common silent-misread bug; declare once, never assume.

### Attribute and label names

| Context | Convention | Example |
|---|---|---|
| Metric attributes | OTel semantic name when defined; otherwise a stable finite custom name | `gateway`, `outcome`, `reason`, `http.request.method` |
| Log attributes | OTel semantic name when defined; otherwise the project's own style, or lowercase with a dotted prefix | `exception.type`, `http.response.status_code`, `svc.order_id` |
| Custom resource or span attributes | `<namespace>.<name>` | `svc.region`, `svc.tenant_id`, `svc.cluster_id` |

Prefer OTel semantic conventions (`http.*`, `db.*`, `messaging.*`, `exception.*`, `service.*`) over ad-hoc names - backends, integrations, and other readers already know what they mean.

## Cardinality Budget

Every unique combination of metric label values creates a new time series. Cost (memory, ingest, query latency) scales with the cross product, not the sum.

Rules of thumb, in order:

1. **Hand-enumeration test.** If you cannot list the possible values, look for a bounded category. Check Sensitive Data before recording the original value anywhere.
2. **Bounded enumerations only.** Acceptable labels look like `gateway` (3–10 values), `outcome` (`ok` / `failed` / `degraded`), `reason` (a known list), `http.request.method`, or status class.
3. **Identifiers, free text, timestamps.** Never label metrics with request or user IDs, IP addresses, full error messages or query strings. Prefer route templates and classified error codes. Omit the raw values unless policy permits the specific use in logs or traces.
4. **When you need both granularities,** keep the metric label bounded (`error_code=gateway_timeout`). Use an approved request ID on the log and `trace_id` for trace correlation.

Anti-pattern:

```
meter.counter("svc.payment.failures").add(1, {
    error: exception.message,    // Every distinct message creates a new time series
})
```

Fix:

```
meter.counter("svc.payment.failures").add(1, {
    error_code: classify(exception), // Bounded set: timeout, network, declined, ...
})
logger.error("Payment processing failed", {
    "exception.type": typeName(exception),
    error_code: classify(exception),
})
```

## Sensitive Data

Logs, traces, and metrics routinely become evidence in incidents, audits, and security reviews. Treat them as if they will be read by people outside the engineering team.

| Category | In logs or traces? | Safer alternative within policy |
|---|---|---|
| Secrets (passwords, tokens, API keys, signed cookies) | Never | `has_token: true`, `auth_method: "bearer"` |
| Government IDs (national ID, tax, health identifiers) | Never | Internal opaque ID |
| Payment instruments (PAN, CVV, full card) | Never | Last 4 digits, tokenised reference |
| PII fields without an approved storage path | No | Internal opaque ID |
| Free-text user input | No (may contain personal data) | Length or classified type |
| Raw exception or vendor message | Only on an approved sanitized path | Stable error type or code |
| Internal IDs (account, tenant, user, request) | Only when needed and permitted | Omit when unnecessary |
| Operation names, route shapes, status codes, durations | Yes | - |

Metric labels must also meet the Cardinality Budget. Even an approved opaque ID is unsuitable as a label.

Redact at the boundary where the value is first introduced. Trusting every downstream caller to redact is how leaks happen. Where you can, shape the field so only a sanitised value fits - `auth_method` accepting an enum, not a credential - so the type system enforces what discipline cannot.

## Anti-Patterns

- **Interpolated message strings.** Defeats grouping and indexing. Use structured attributes.
- **Severity by feeling.** A validation failure is not `ERROR`. A 4ms query is not `WARN`. Pick by who needs to act and how soon.
- **Metric label explosion.** See cardinality rules. The only safe label values are ones you can list from memory.
- **Logs without a span.** Start or continue a span at the work-unit boundary. Extract message context and use the parent or link model required by the current topology; start a root only when no valid upstream context exists.
- **Logs as metrics.** Parsing logs at query time to derive a rate is fragile and expensive. Emit the counter from the application instead.
- **Hot-loop logging.** A log inside a 10k-iteration inner loop is a self-inflicted incident. Aggregate, then emit one summary at the end.
- **Double-logging the same error.** A wrapper logs the exception, the caller catches and re-logs it. The reader thinks two things happened. Catch and rethrow; log once at the boundary that has the context.
- **Conditional severity** (`logger.log(level=isInternalCaller ? WARN : ERROR, ...)`). Suggests severity is not load-bearing for either path. Pick one or split the events.
- **Renaming live metrics in place.** Dashboards, alerts, and saved queries reference the old name silently. Treat metric names as a public API: deprecate, dual-emit, then remove.
- **Adding a metric without naming the dashboard or alert it serves.** If you cannot name the consumer, you probably do not need the metric.

## Verification Gate

Before claiming new instrumentation is done, demonstrate it does what the reader expects.

1. **Logs:** find the new log in the backend by message and one expected attribute. If no backend is available, use a local OTel collector, test exporter, or captured structured-log output and label the proof as local-only. Confirm `trace_id` is present, or note explicitly that the call site has no active span and why.
2. **Metrics:** confirm the metric appears with the expected label set and unit in the backend or a local test exporter. Exercise the instrument and check the result in a test run. For histograms, verify bucket boundaries cover the expected range.
3. **Cardinality:** for each new label, list the possible values. If the list is open-ended, the design is wrong - fix before merging.
4. **Consumer named:** state the dashboard panel, alert rule, or runbook step this signal exists to serve. If you cannot name one, reconsider whether it should exist.
5. **Sensitive-data grep:** before merging, grep the diff for any field name in the sensitive-data table. Catching this in review beats catching it in a compliance audit.

Verification is the difference between "I added a log" and "I added a useful log". The first is trivial; only the second pays off.

## Related References

- `.goat-flow/skill-docs/skill-preamble.md` - Proof Gate and OBSERVED / INFERRED tagging discipline applied when this playbook directs you to verify instrumentation.
- `.goat-flow/skill-docs/skill-conventions.md` - footgun and lesson entry shapes for recording recurring instrumentation traps with file evidence.
- [OTel events](https://opentelemetry.io/docs/specs/semconv/general/events/) - logs that mark a moment in a trace.
- [Deprecating span events](https://opentelemetry.io/blog/2026/deprecating-span-events/) - why new code writes a log for a moment in a trace.
- [OTel messaging spans](https://opentelemetry.io/docs/specs/semconv/messaging/messaging-spans/) - parent and link guidance for message creation contexts.
- [OTel metric semantic conventions](https://opentelemetry.io/docs/specs/semconv/general/metrics/) and [HTTP metrics](https://opentelemetry.io/docs/specs/semconv/http/http-metrics/) - authoritative units and attribute names.
