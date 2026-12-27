---
goat-flow-reference-version: "1.22.0"
---
# UI/UX Design

This reference covers planning, building, simplifying, reviewing and testing web UI, including webviews in desktop apps. Start with what the person came to do and make the smallest change that helps them finish.

## Availability Check

Load this guide before choosing or judging a layout, control, label or interaction. It needs no installation. Follow platform conventions for native controls. Brand strategy and long-form writing are out of scope.

- For live inspection or one screenshot, follow [browser-use.md](./browser-use.md). For a known set of pages, use [page-capture.md](./page-capture.md). Capture alone needs no design review.
- If rendering is unavailable, trace the flow in source and inspect any supplied screenshots. Name the missing check for each uncertain conclusion. Never claim a visual or interaction pass from source alone.
- Plans describe outcomes and checks. Reviews report findings. Neither changes the product. In QA, respect analysis-only and no-run instructions.

> **Illustrative examples throughout show how to apply a rule. They are never evidence.**

## Project Authority

Project standards, approved exceptions and established patterns govern design choices. When no project convention settles a choice, use these defaults. Project preferences and these defaults cannot override current instructions, accepted architecture, safety, verified facts, evidence requirements or verification gates.

- An **approved mockup** specifies what it shows. Add no invented copy or decoration. Derive missing states from the closest working pattern and disclose the assumption. An **inspiration image** suggests a direction.
- A **tidy-up** preserves the design and capabilities. Unless already authorised, ask before redesigning, removing a function, departing from an approved design or adding a dependency.
- If the brief risks lost work or blocks access or recovery, show the conflict and recommend the smallest fix. Continue independent work.

## Choose the Workflow

1. Identify who uses the screen, the decision they face, what must stay and how they will recognise success.
2. Find the nearest working screen, shared components, style values and project decisions. Ask only about decisions that change the flow or are costly to reverse.
3. Use **Design** for layout, **Deslop** for clutter and **Usability** for behaviour. Verify affected paths and run required project checks when authorised.

| Request | Where to stop |
|---|---|
| Change a label | Check meaning and fit in context. For a control, check that its accessible name contains the visible text ([2.5.3](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)). |
| Add a control | Check focus, activation, result and a likely failure if it can fail. |
| Tidy a screen | Account for every displaced fact and function. Repeat the task. |
| Match an approved mockup | Compare all four layers in the [Verification Gate](#verification-gate). |
| Build a flow | Follow one journey from entry to outcome, including recovery. |
| Change a shared component | Find its consumers. Check the tightest layout and a contrasting use. |
| Start a product | Prove one agreed journey with realistic data before extending the design. |

Address blocked tasks and lost work first, then misleading states and access barriers, missing recovery, hierarchy and finally polish.

## Design

### Choose what leads

Choose per screen. The same product can sell a service, explain it and run a busy queue.

| People come to | Lead with | Avoid |
|---|---|---|
| Operate a queue | Records, filters and actions beside the selection | A summary that pushes the work below the fold |
| Spot a change | The exception, baseline, age and next action | Equal emphasis on every metric |
| Compare options | Aligned facts in a stable order, with units | Hiding the difference behind separate tabs |
| Configure something | Related choices, their consequences and when they apply | Mixing immediate changes with drafts silently |
| Read or learn | The question and navigable headings. For long prose, try 45–75 characters per line | Repeated callouts interrupting the argument |
| Decide whether to trust a product | A specific promise, real evidence and one next step | Slogans or borrowed credibility |
| Explore an experience | The object itself, an obvious way in and a way back | Making animation the only way to navigate |

### Compose the screen

- **Put the deciding fact beside the action.** Show the total and renewal date beside “Start subscription”. Emphasise one main action per decision.
- **Group with space first.** Keep a heading closer to its contents than to the preceding group. Align related edges. Add a divider or a surface only where the boundary still needs explaining.
- **Use type to show relationships.** Give headings, labels and values consistent styles for their roles. Add a size only when it clarifies hierarchy.
- **Make comparisons easy.** Align values and format dates, numbers and units consistently for the reader’s locale.
- **Give colour a job.** Distinguish action, selection and status. Add text or a recognisable shape for status. Use shared colour roles and inspect each supported theme against its actual background.
- **Reuse behaviour.** Prefer a suitable project component, then native HTML, then an accessible primitive already installed. A custom control owes the full keyboard, focus and assistive technology behaviour. Share components when their purpose and behaviour agree.
- **Cover the logo.** Can someone tell what this does from the objects, words and imagery? A kiln monitor might lead with a firing curve and the next temperature hold. Never present stock imagery as the actual product, place or person.

Recommend one direction. If two layouts change how people work, compare them with the same awkward data and explain the trade-off. For a new interaction, follow a working example through completion and cancellation before inventing one. Distinguish inspected examples from memory.

## Deslop

Squint at the rendered screen. What wins attention? Then read each element and identify the decision, fact or action it supports. Make one pass, look again and restore anything whose absence makes the task harder.

| You see | Try | Keep it when |
|---|---|---|
| A stripe on every row | Remove the stripes | They flag a state also named in text |
| Boxes inside boxes | Group with space and alignment | People select, open or move the group as a unit |
| A small capital label over every heading | Keep the clearer name | The label distinguishes categories |
| An introduction repeating the title | Lead with the task | It explains a limit, format or consequence |
| “Seamlessly”, “unlock” or “supercharge” | Name the concrete result | It is approved campaign copy |
| A badge on every row | Emphasise exceptions, retain status text | People scan by every status |
| A pulsing “live” dot | Show when data was last confirmed | A real signal drives it and disconnection is visible |
| A wall of number tiles | Lead with items needing action | Each figure informs a decision and has a source, unit and period |
| Glass or glows on every panel | Remove competing emphasis | The approved design uses them or testing shows people lose track of the active layer without them |
| A generic blue-purple gradient, cream and rust palette or neon on black | Choose colours from the product and brief | The brief, brand guide or established product palette calls for it |
| Emoji or sparkles on controls | Use the project icon set or words | They come from user content or the project’s established, labelled icon set |

**Protect what works.** Preserve established branding, expressive campaign type and useful density. Check who relies on filters, sort order, timestamps, warnings and legal text before moving them. If you cannot explain where a function went, keep it.

**Keep claims grounded.** Never invent quotes, counts, status or product claims. Mark sample data as such.

## Usability

### Actions and dialogs

- Use links for destinations and buttons for actions. Name the result (“Send invoice”). Keep nouns and verbs consistent through confirmation. Explain unavailable actions where people can find the reason.
- If a row has one destination, consider extending its named link across the row. Keep text selectable and menus and checkboxes independently operable.
- Keep focus visible and in logical order. Make hover actions available by touch and keyboard. For dragging, offer a [single-pointer alternative](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) such as move buttons, plus keyboard operation.
- Ask small questions in place. Prefer steps or a page to stacked dialogs.
- Name each [modal dialog](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/), make the background inert and move focus inside. Keep Tab and Shift+Tab within it. Support Escape and a visible close action. Return focus to the opener or a sensible successor.
- Before a destructive action, name the item and what will be lost. Offer safe undo or confirm irreversible actions before proceeding.
- Guard unsaved work on exit, including Back. Restore list position, filters and selection when returning.

### Forms and outcomes

Keep labels visible and state constraints before entry. Choose appropriate types and autofill. Allow paste and password managers. Distinguish immediate controls from changes awaiting Save.

[Keep browser zoom enabled](https://www.w3.org/WAI/standards-guidelines/act/rules/b4f0c3/). On narrow screens, start with field text of at least 16 CSS pixels to [reduce automatic zoom on focus in iPhone Safari](https://www.danburzo.ro/css-safari-zoom-inputs/).

On invalid submission, keep safe input, explain each correction beside its field and associate the message programmatically. Focus the error summary or first invalid field. Keep secrets out of persisted drafts and evidence.

Choose reachable states from the data contract and permissions. Exercise combinations that change the next safe action.

| State | What people see and can do |
|---|---|
| First load | Show progress in the expected space. Wait for a successful response before declaring a list empty. |
| Nothing yet | Explain what belongs here. Offer the first permitted action. |
| No matches | Keep the query and filters visible and easy to clear. |
| Partial data or failed refresh | Keep still-authorised results visible. Mark age and gaps. Retry the failed read. |
| Load failed | Name what failed and offer retry or another route. |
| Access denied or lost | Withhold or remove restricted content. Offer permitted next steps without revealing protected details. |
| Saving or queued | Distinguish “Saving” from “Waiting to sync”. Guard against repeat submissions. Say “Saved” only on confirmation. |
| Save rejected | Retain the draft. Explain how to correct or safely retry it. |
| Outcome unknown | A timeout may follow success. Check the authoritative record or request status before retrying. If unresolved, preserve the draft and provide a safe follow-up. |
| Concurrent edit | Preserve both versions where permitted. Show what changed and let the person resolve the conflict. |

For consequential actions, trace what prevents a retry from charging, booking or sending twice. A disabled button alone cannot prevent duplicate effects.

Ignore obsolete responses that would replace newer results. Make [status messages (4.1.3)](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html) available to assistive technology without moving focus or announcing them twice.

### Real data, motion and access

- **Data.** Try a long translation, an unbroken address, missing media and lists with zero, one and many records through normal data paths.
- **Layout.** Check the narrowest container and supported writing directions. Decide what wraps, moves or scrolls. Keep deciding values legible and shortened text recoverable.
- **Stability.** Reserve space for late content so a slow response cannot move a different action under the pointer.
- **Motion.** Use movement to explain a change. Keep repeated work fast and transitions interruptible. With reduced motion, preserve the outcome without unnecessary movement.

Follow the project’s accessibility standard. These selected WCAG 2.2 A and AA checks do not establish conformance.

- **Contrast.** Measure [text (1.4.3)](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) against its background. The minimum is 4.5:1, or 3:1 for large text, subject to the criterion’s exceptions. [Required visual cues (1.4.11)](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html) for controls, states and meaningful graphics need 3:1 against adjacent colours where applicable.
- **Size.** Aim for [pointer targets (2.5.8)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) at least 24 by 24 CSS pixels. For smaller targets, centre a 24 CSS pixel diameter circle on each bounding box. Check for intersections with other targets or other undersized targets’ circles. Consider exceptions such as inline links.
- **Reflow.** Check [vertical pages at 320 CSS pixels wide (1.4.10)](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html) and separately [resize text to 200% (1.4.4)](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html). Preserve content and function. Confine two-dimensional scrolling to parts that require it, such as a map.
- **Focus.** Keep controls fully visible around sticky bars. [2.4.11](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) concerns a focused component hidden **entirely** by author content. Check [focus indicator visibility (2.4.7)](https://www.w3.org/WAI/WCAG22/Understanding/focus-visible.html) separately.
- **Meaning.** Use logical headings, name icon buttons and supply equivalent text for informative images. Give decorative images empty alt text.

## Verification Gate

Use safe test data. **Stop before any unauthorised external effect.**

Match checks to the request and mode. For a label alone, use the [“Change a label” row](#choose-the-workflow) and skip to [reporting](#report-the-evidence).

1. **Inspect the rendered screen.** Check the usual and constrained layouts. Compare with the original or mockup at the same size, state and data when available.
2. **Check visual polish.** Does the hierarchy draw the eye to the main task? Check spacing, alignment and typography for consistency across related elements.
3. **Test interactions.** Complete the task from its normal entry point by pointer and by keyboard. Check the visible result each time.

| When this applies | Check |
|---|---|
| Approved mockup | Compare structure → wording and values → data bindings and actions → spacing, type and colour. Record differences at each layer. |
| Tidy-up | Account for each removal and where its information or function went. |
| Fix | Replay the original conditions and check a neighbouring case for regressions. |
| Possible failure | Trigger a likely failure and recover. Check that safe input survived. |
| Consequential action | In an isolated test, simulate a lost response after success. Follow the recovery path and verify exactly one effect in the authoritative record. |
| Promised persistence | Reload and find the saved result. |
| Motion | Reverse the transition midway. Repeat with reduced motion. The final state must match the last accepted input. |

### Report the evidence

- Pass only what the evidence demonstrates. Report changes, preserved behaviour, open decisions and any failing step with its impact.
- Mark direct evidence `OBSERVED`, deductions `INFERRED` and missing checks `UNVERIFIED`. Include relevant size, state, input method and the next check.
- For checks only a person can perform, use `HUMAN-PENDING: <what needs checking>`. Give the starting state, action and expected result.
- A screenshot shows one state at one size. A narrow desktop window cannot prove phone behaviour. An automated scan cannot prove screen reader behaviour.

In review, give the location, affected person, evidence, consequence and smallest fix. Cite source by file and semantic anchor such as `(search: "unique text")`. Group repeated symptoms by verified cause. Separate preferences from defects.

For a standards finding, report the edition, level, criterion, measurement or observation and exceptions ruled out.

## Troubleshooting

| Symptom | Check first | Try if confirmed |
|---|---|---|
| Style has no effect | Computed value and winning rule | Fix the responsible selector or token |
| Address pushes out a button | Flex or grid child cannot shrink | `min-width: 0` on the child and `overflow-wrap: anywhere` on text |
| Totals jump as digits change | Unequal digit widths | `font-variant-numeric: tabular-nums` |
| Page jumps sideways | Scrollbar appears | `scrollbar-gutter: stable` on the scroller |
| Clipped menu | Ancestor with `overflow: hidden` | Use the project overlay outside that ancestor or a suitable native [popover](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Global_attributes/popover) |
| Hover moves nearby controls | Border changes dimensions | Reserve a transparent border |
| Focus lands behind a header | Scroll container ignores sticky height | Set `scroll-padding-block-start` on that container |

## Worked Example

**Illustrative tidy-up report.** “Removed uniform row stripes and kept a badge for late parcels. Every status remains readable. Kept the depot filter and both delivery dates. At 360 and 1280 CSS pixels, I filtered by depot, opened a late parcel by keyboard and returned to the same filtered row (`OBSERVED`). Screen reader announcements remain `UNVERIFIED`.”

## Related References

Use [test-selection.md](./test-selection.md) for automated coverage decisions, [writing-human-facing-prose.md](./writing-human-facing-prose.md) for longer copy and [ai-image-creation.md](./ai-image-creation.md) for generated imagery.

<!-- Informed by Impeccable, Interface Design, Design Partner, Emil Kowalski’s design skills, Vercel’s Web Interface Guidelines and @gkurttech’s “How to unslop your UI”. -->
