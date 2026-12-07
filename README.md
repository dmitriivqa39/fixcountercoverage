# CssHitsCounter lab

A static test site for AdGuard's CSS hits counter (`CssHitsCounter` from
`tswebextension`). It answers two questions without trusting the page:

1. **Is the counter running?** A raw page canary is removed once; the counter is
   detected only if that node is re-inserted by something other than the page.
2. **What does the counter's temporary re-insertion of removed nodes do to page
   state?** Phase A records what the browser does on its own; Phase B removes the
   bait and records every external re-insertion over a full window.

- Published: `https://dmitriivqa39.github.io/fixcountercoverage/`
- Local: `http://localhost:8000/`
- No build, no package manager, no dependencies, no external requests, no fonts.

**Current build:** the hub and the E01–E13 detection suite, plus all seven group pages
(forms, CSS, DOM, mechanics, frames, modern, allowlist) and the frame child. The site is
complete; see [Status](#status).

## How the probe works

The counter is created by the AdGuard extension at document start when hit
statistics are collected. Its relevant behaviour:

- The page removes a node. The counter's `PendingProbesCollector` has already seen
  the node in the DOM, so it keeps a reference.
- It re-inserts the node at the saved target/position, reads computed style,
  including `--adguard-hit`, and removes it again **in the same task**. There is no
  paint and no animation frame in between.
- Retries stop globally on the first marker hit: `markerStylesApplied` is page-global
  and sticky. The 500 ms full scan of attached elements also sets it. A filtered bait
  in steady state is therefore probed once per removal, not five times.
- A native-filtered bait carries
  `display: none !important; --adguard-hit: 'adguard<id>%3B<offset>' !important`
  while probed. No box means no autofocus, no `@starting-style`, no animation, no
  ResizeObserver/IntersectionObserver callback, and no SMIL restart.
- AdGuard CSS rules use `#$#selector { style }` and set the native
  `--adguard-hit` marker. ExtendedCss CSS rules use `#$?#selector { style }` and are
  applied imperatively; their hit is represented by the `content` marker used by
  `countAffectedByExtendedCss`, not by `--adguard-hit` on the element.
- Attached-element hits are page-observable: the page reads `--adguard-hit` on the
  probe, keeps the filter id (must be 0) and the number as evidence only. The number
  is the character offset of the rule's line start in the pasted source, NOT an
  ordinal, so nothing may map it to a rule. A scenario PASSes only when exactly one
  of the page's rules matches that element, the element's open tag is recorded and
  compared, any scenario-specific page-observable insertion/dedupe condition holds
  (not the hit count), and the rule's computed effect is present. If two page rules
  match, the page names both rules and returns VERIFY, not FAIL.
- Removals after `MAX_OBSERVATION_TIME_MS` (30 s) are never probed. The pending
  queue is capped at 500 probes and keeps the earliest.

The harness therefore never fakes a result: detection comes from an ownership
ledger, not from CSS. It installs a `MutationObserver` on `document` before the
canary, records every node the page intentionally inserts, and **counts an external
re-insertion only when a ledgered node appears in `addedNodes` and the page did not
insert it in that turn**. Identity matching only; `isConnected` is never required at
callback time.

### Phase A vs Phase B

- **Phase A** is a browser baseline. The page detaches its own A bait, re-inserts
  it at the saved position, reads a snapshot synchronously, and leaves it attached
  (`A-sync`; `A-park` and `A-rm` variants exist for later scenarios). Phase A
  results are evidence and are excluded from the Phase B verdict.
- **Phase B** is the measured path. The page only detaches the B bait. A 50 ms
  sampler and event counters run for the full window; the final snapshot is taken
  after the window plus a short settle. The verdict is based on Phase B.

A guard scenario (custom element, ignored tag, shadow root) additionally uses a
same-task raw control: its PASS requires the control to be re-inserted and the
guarded node not to be.

## Quick start

```sh
cd fixcountercoverage
python -m http.server 8000
```

Open `http://localhost:8000/`.

- Use the same origin for results: `localhost` and the published Pages site do
  not share `localStorage`.
- Reload between passive runs. One run per page load is a hard rule; a second run
  is contaminated by sticky marker state, hit dedupe, and the 30 s window.

## Prerequisites

1. Install the **AdGuard browser extension** (or a desktop AdGuard that injects
   into this browser).
2. Enable **“Help develop AdGuard filters”**:
   Options → General → Miscellaneous. The current KB label is **“Send statistics for
   ad filters usage”**; older builds call it **“Collect hits statistics”**. It is off by
   default.
3. Or open the **Filtering Log** and keep it open; the counter is created while the
   log is open.
4. **Reload the page after changing the setting or the user rules.** The counter is
   created at document start.
5. MV3 builds disable statistics on allowlisted sites; MV2 builds do not. Check the
   allowlist if the canary says *not detected*.
6. Only `http(s)` pages are injected. `file://` shows a banner and no content
   script; every scenario then reports NOT DETECTED/SKIP.
7. The collector stops after 30 s from document start. Run the suite soon after
   loading a page.

## User rules

Copy **ALL rules (62)** once into **AdGuard → Filters → User rules**, save, then reload
the page. Every rule targets a class or slug that exists only on its own page, so rules
for other pages match nothing; the raw canary needs no rule, and `##.csshc-canary` only
exists on the hub. The per-page setup cards keep **Only this page (N)** for narrow,
retry-sensitive runs such as M01. `HOST##body` is never included; do not add it.
`HOST` below stands for `dmitriivqa39.github.io` on Pages and `localhost` locally;
`localhost` rules use the bare hostname, without the port.

Each page shows its own subset in the “Before you run” setup card, with the
**Copy ALL rules (62)** primary button and per-rule copy buttons. The full 62-rule list
is below and in the hub’s filter-rules reference; page lists are subsets.

### Published site (`dmitriivqa39.github.io`)

```text
dmitriivqa39.github.io##.csshc-canary
dmitriivqa39.github.io##.csshc-attached
dmitriivqa39.github.io##.csshc-format
dmitriivqa39.github.io##span.csshc-multi
dmitriivqa39.github.io##div.csshc-multi
dmitriivqa39.github.io##.csshc-str
dmitriivqa39.github.io##.csshc-pseudo::before
dmitriivqa39.github.io##.csshc-parent
dmitriivqa39.github.io##.csshc-has:has(> .csshc-kid)
dmitriivqa39.github.io#$#.csshc-ext { background: rgb(1, 2, 3) !important }
dmitriivqa39.github.io#$#.csshc-content { content: 'keep' !important }
dmitriivqa39.github.io#?#.csshc-exthas:has(> .csshc-kid)
dmitriivqa39.github.io##.csshc-opt
dmitriivqa39.github.io##.csshc-multi-opt
dmitriivqa39.github.io##.csshc-optgroup
dmitriivqa39.github.io##.csshc-radio
dmitriivqa39.github.io##.csshc-check
dmitriivqa39.github.io##.csshc-autofocus
dmitriivqa39.github.io##.csshc-input
dmitriivqa39.github.io##.csshc-textarea
dmitriivqa39.github.io##.csshc-opt-attr
dmitriivqa39.github.io##.csshc-opt-idl
dmitriivqa39.github.io##.csshc-opt-plain
dmitriivqa39.github.io##.csshc-start
dmitriivqa39.github.io##.csshc-hasbait
dmitriivqa39.github.io##.csshc-counter
dmitriivqa39.github.io##.csshc-anim
dmitriivqa39.github.io##.csshc-dialog
dmitriivqa39.github.io##.csshc-pop
dmitriivqa39.github.io##.csshc-canvas
dmitriivqa39.github.io##.csshc-ce
dmitriivqa39.github.io##.csshc-cediv
dmitriivqa39.github.io##.csshc-host
dmitriivqa39.github.io##.csshc-img
dmitriivqa39.github.io##.csshc-video
dmitriivqa39.github.io##.csshc-iframe
dmitriivqa39.github.io##.csshc-svg
dmitriivqa39.github.io##.csshc-svgdiv
dmitriivqa39.github.io##.csshc-row
dmitriivqa39.github.io##.csshc-bait
dmitriivqa39.github.io##.csshc-slotted
dmitriivqa39.github.io##.csshc-container
dmitriivqa39.github.io##.csshc-nested
dmitriivqa39.github.io##.csshc-incontainer
dmitriivqa39.github.io##.csshc-reattach
dmitriivqa39.github.io##.csshc-deep
dmitriivqa39.github.io##.csshc-scriptdiv
dmitriivqa39.github.io##.csshc-hit
dmitriivqa39.github.io##.csshc-cap
dmitriivqa39.github.io##.csshc-batch
dmitriivqa39.github.io##.csshc-late
dmitriivqa39.github.io##.csshc-restricted
dmitriivqa39.github.io##.csshc-srcdoc
dmitriivqa39.github.io##.csshc-framehit
dmitriivqa39.github.io##.csshc-route-opt
dmitriivqa39.github.io##.csshc-ce-edit
dmitriivqa39.github.io##.csshc-sel
dmitriivqa39.github.io##.csshc-slide
dmitriivqa39.github.io##.csshc-fs
dmitriivqa39.github.io##.csshc-sentinel
dmitriivqa39.github.io##.csshc-ro
dmitriivqa39.github.io##.csshc-ctl
```

### Local server (`localhost`)

Same list with `dmitriivqa39.github.io` replaced by `localhost`:

```text
localhost##.csshc-canary
localhost##.csshc-attached
localhost##.csshc-format
localhost##span.csshc-multi
localhost##div.csshc-multi
localhost##.csshc-str
localhost##.csshc-pseudo::before
localhost##.csshc-parent
localhost##.csshc-has:has(> .csshc-kid)
localhost#$#.csshc-ext { background: rgb(1, 2, 3) !important }
localhost#$#.csshc-content { content: 'keep' !important }
localhost#?#.csshc-exthas:has(> .csshc-kid)
localhost##.csshc-opt
localhost##.csshc-multi-opt
localhost##.csshc-optgroup
localhost##.csshc-radio
localhost##.csshc-check
localhost##.csshc-autofocus
localhost##.csshc-input
localhost##.csshc-textarea
localhost##.csshc-opt-attr
localhost##.csshc-opt-idl
localhost##.csshc-opt-plain
localhost##.csshc-start
localhost##.csshc-hasbait
localhost##.csshc-counter
localhost##.csshc-anim
localhost##.csshc-dialog
localhost##.csshc-pop
localhost##.csshc-canvas
localhost##.csshc-ce
localhost##.csshc-cediv
localhost##.csshc-host
localhost##.csshc-img
localhost##.csshc-video
localhost##.csshc-iframe
localhost##.csshc-svg
localhost##.csshc-svgdiv
localhost##.csshc-row
localhost##.csshc-bait
localhost##.csshc-slotted
localhost##.csshc-container
localhost##.csshc-nested
localhost##.csshc-incontainer
localhost##.csshc-reattach
localhost##.csshc-deep
localhost##.csshc-scriptdiv
localhost##.csshc-hit
localhost##.csshc-cap
localhost##.csshc-batch
localhost##.csshc-late
localhost##.csshc-restricted
localhost##.csshc-srcdoc
localhost##.csshc-framehit
localhost##.csshc-route-opt
localhost##.csshc-ce-edit
localhost##.csshc-sel
localhost##.csshc-slide
localhost##.csshc-fs
localhost##.csshc-sentinel
localhost##.csshc-ro
localhost##.csshc-ctl
```

### Rule notes

- **Never add `##body`.** `body` and `html` are in `IGNORED_TAGS`; the counter
  never re-inserts them, and hiding the body would break the page.
- **Do not copy the canary rule to other pages.** `##.csshc-canary` is index-only:
  an early filtered hit sets the page-global marker-styles flag and masks retry
  measurements elsewhere.
- The canary itself works without any rule. Rules only add the positive-marker,
  selector-semantics, ExtendedCss, and scenario-specific coverage.
- The hub's rule cards have Copy buttons that emit the real hostname; each group page's
  "Before you run" card also has `Copy ALL rules (62)`. Use them, or edit the two blocks above.

## Page map

| File | Area | IDs | Rules | Runtime | Status |
|---|---|---|---|---|---|
| `index.html` | Hub + detection suite | E01–E13 | canary + attached + ExtendedCss | ~8 s | implemented |
| `csshits-forms.html` | Forms, selection, focus | S01–S08, S27, S28, S31 | `.csshc-opt` etc. | ~16 s | implemented |
| `csshits-css.html` | CSS side effects, top layer | S10–S15, S22, S30 | `.csshc-start` etc. | ~11 s | implemented |
| `csshits-dom.html` | DOM structure, guards, ordering | S16, S16b, S17–S24, S29, N01–N05 | `.csshc-ce` etc. | ~16 s | implemented |
| `csshits-mechanics.html` | Limits, queue, retries | M01–M06 | `.csshc-hit` etc. | ~40 s | implemented |
| `csshits-frames.html` | Frames | F01–F05 | `.csshc-framehit` etc. | ~9 s | implemented |
| `csshits-frame.html` | Frame child page | helper | none (raw canary) | — | implemented |
| `csshits-modern.html` | P7 hypotheses | H-SPA1 … H-IME | `.csshc-route-opt` etc. | ~13 s | implemented |
| `csshits-allowlist.html` | Allowlist / pause protection | A01 | `.csshc-ctl` | ~5 s | implemented |

### Allowlist / pause protection (A01)

`csshits-allowlist.html` tests whether `CssHitsCounter` touches a page it must leave alone
(GitHub issue #3686). It uses three page-observable signals:

1. **`HOST##.csshc-ctl`** hides a control element while filtering is on. Hidden means
   filtering is still active for this page; visible means the origin is allowlisted,
   protection is paused, or the extension is absent.
2. **A rule-free canary** (the same `csshc-canary-raw` mechanism as the rest of the lab)
   is the only proof that the counter ran: no rule matches it, so only the counter's
   `PendingProbesCollector` can reinsert it.
3. **A placeholder `<select>`** like S01: the page removes “Loading…”, appends A–D and
   selects C, then records the final index and whether the page fired `change`.

Choose one setup, reload, and run once:

- **Allowlist this origin:** control visible, counter must not run → A01 **NO ACTIVITY**
  (INFO) over http(s).
- **Pause protection:** control visible, counter runs in the affected build → A01
  **FAIL**, check `A01/COUNTER_ON_UNFILTERED_PAGE`, with the actual external-insertion
  count and timings, the select `pre → final` index, and `change=0`.
- **Statistics off:** pause or allowlist the origin too, so the control is visible, then
  A01 reports **NO ACTIVITY**. If the control stays hidden, A01 reports **SETUP** and
  judges nothing.
- **Extension absent:** over `file://` there is no content script and A01 reports
  **NOT DETECTED**, the normal result.

NO ACTIVITY is counted with INFO and can never become PASS: an allowlisted origin and
statistics-off both look like silence to the page, so the page does not claim the
statistics setting is off. Only an external reinsertion of a ledgered node is detection.
Over http(s) the page also cannot prove that an absent extension is absent rather than
silent, so that case shares NO ACTIVITY; over `file://` no content script is possible and
the result is NOT DETECTED. The page has no manual marking step and does not use the
Filtering Log.

## How to read results

Every scenario has a badge, a one-line evidence string, and a details block with
the Phase A baseline and Phase B window. The evidence string is the primary record;
the JSON below it is for export.

- **PASS** — every applicable gate passed automatically: page canary detected,
  expected external reinsertion observed (or the guard's control observed and the guard
  itself not reinserted), required rule present, no damage signature.
- **FAIL** - the counter was detected and a damage or anomaly signature from the
  spec table was observed. FAIL is never reported without detection. Every FAIL card opens
  a **What failed** block with `check`, `expected`, `actual`, `selector`, `element`,
  `rule`, `phase`, `atMs`, and the optional Phase A `baseline`/`detail`; the page report
  JSON and **Copy page report** carry the same structured `failure` object.
- **NOT DETECTED** — the page canary was not detected, or an expected external
  reinsertion did not happen. This is the correct result with the extension off.
- **SETUP** — A01 only: the control rule is still hiding the control, so filtering is on
  for this page. Pause protection or allowlist the origin, reload, and run again; nothing
  is judged. SETUP is never PASS or FAIL.
- **NO ACTIVITY** — A01 only: the control is visible but no external reinsertion and no
  select change were observed. This is expected silence when the origin is allowlisted or
  statistics are off; it is counted with INFO and never becomes PASS because the page
  cannot read the extension's statistics setting.
- **SKIP** — the scenario cannot run in this context (for example `file://`).
- **NEEDS-RULE** — the user rule for this fixture is absent or not applied. Add the
  rule, reload, and run again. This is normal on a first visit.
- **VERIFY** — an unsettled claim (or an unexpected marker shape). Report it; do not
  treat it as PASS. S04, S27-IDL, S28, S29, and S30 stay VERIFY when the claim is
  unsettled; with the counter off they are NOT DETECTED.
- **INFO** — observation only, excluded from PASS/FAIL counts.
- **PENDING / RUNNING / STOPPED** — no completed verdict.

Page headline: FAIL if any FAIL; INCONCLUSIVE if the canary is off or there is no
data; PARTIAL if any blocking non-PASS remains; PASS only if every applicable gate
passed. INFO observations do not block a page PASS, except NO ACTIVITY, which blocks it
because silence is not proof that the counter is off.

### How hits are verified

The page verifies a hit from a non-empty `--adguard-hit` marker with filter id 0
(user filter), the element's own open tag, and the fact that exactly one page rule
matches that element. The computed effect (background, content, hidden, position) is
checked where relevant. The number inside the marker is the character offset of the
rule's line start in the raw user-rules source, NOT an ordinal; the page never maps it
to a rule. The Filtering Log is only for reading the text of an id; it is not part of
the verdict.

N03 PASSes on what the page can prove: the reattached element stays at position 1, is
not duplicated, and carries a fresh user-rule marker (filter id 0), with exactly one
matching rule and a matching open tag. The hit count is not page-observable; the
external evidence from the v10 real run's Filtering Log (two rows for
`##.csshc-reattach` on that element) is recorded as a note, not as a verdict input.
S31's count is per removal: one row on the first removal, none on the second (dedupe),
2 across the page phases. E13's `#?#` ExtendedCss rule hides or removes the element
without exposing a `--adguard-hit` marker, so E13 is VERIFY (rule uniqueness + open tag
+ hidden effect are recorded). E05 keeps two rules on the page, but its probed div
matches only the div-specific rule, so it can PASS honestly; if two page rules ever
match the same element, that ambiguity is VERIFY (both rules named), never FAIL. The
page report and `window.__csshc.report()` carry `expectedHit` for the separate
real-extension comparison. An overall PASS is intentionally rare: some cards are
VERIFY/SKIP by design (S29, S30, H26), and a `NEEDS-RULE` card still means the rule set
is incomplete.

### Honesty rule

A marker, a hidden element, or a page-owned `--adguard-hit` value is not proof that
the counter ran. Only an external re-insertion of a ledgered node is detection.
Without detection no scenario can PASS, and no scenario can FAIL on damage.

## Hub aggregation

Each page stores one record under `csshits:v1:page:<id>` (`index`, `forms`, `css`,
`dom`, `mechanics`, `frames`, `modern`, `allowlist`) with schema `csshits-page/1`. The hub:

- reads all keys, validates the schema, ignores corrupt records, and lists orphan
  keys whose page id is unknown;
- shows page, area, last run, counter status, headline verdict, and counts;
- refreshes on `storage` events, when the tab becomes visible, and on demand;
- exports `{schema:'csshits-hub/1', generatedAt, hub, pages, missing}` through the
  Clipboard API, with the JSON shown on the page when the clipboard is blocked;
- clears all eight keys only after a two-click arm/confirm.

Local and published runs are different origins and never merge. The hub headline is
FAIL if any page FAILs, INCONCLUSIVE without data or with the hub canary off,
PARTIAL if a page is missing or not PASS, and PASS only when all eight pages PASS.

## Known limitations

- The synchronously removed probe blinds page observers: transition, animation,
  `@starting-style`, scroll-snap, ResizeObserver/IntersectionObserver callbacks, and
  SMIL events are generally unreadable.
- Native-filtered baits are `display:none` while probed, so focus, layout, canvas
  resize, and animation effects on them are false negatives by design.
- ExtendedCss counts via `content`, not `--adguard-hit`; reading the element marker
  on an ExtendedCss `#$?#` element stays empty even when counted. A normal `#$#` CSS
  rule does set the native `--adguard-hit` marker (E11/E12).
- A pseudo-element rule puts the marker on `::before`, so the element marker is
  empty (known false negative, tested by E07).
- Two matching rules produce one computed marker: the cascade winner. N rules do
  not give N readable hits.
- The pending queue is capped at 500 and keeps the earliest removals; later baits
  are silently dropped.
- `PendingProbesCollector` keeps a `collectedElements` WeakSet: re-adding and re-removing
  the same element is not probed again. S31 shows the second removal as `r2=0`, so the
  expected steady-state pattern is one insertion on the first removal and none on the
  second.
- The collector stops 30 s after document start. `Run all` after that yields
  "not detected" for removed baits.
- `srcdoc` and `about:blank` frame injection timing is browser- and build-dependent;
  the frame page decides with its own canary.
- MV2/MV3 allowlists, shipped-build differences, and open Filtering Log state can
  change whether the counter exists; always read the page canary first.

### Findings from the AdGuard v5.6.2 MV3 run

- **E11/E12 (`#$#` user rules).** `#$#` is the correct AdGuard CSS-rule syntax; the
  earlier `$#` was a lab typo and was ignored by the extension. The `#$#` rule applies
  the style and sets the native `--adguard-hit` marker (`bg=rgb(1, 2, 3)`,
  `content="keep"`, marker `adguard0%3B…`); the hit count still needs the Filtering
  Log. `#$?#` is used for ExtendedCss CSS rules. E11/E12 now PASS when the style and
  the native marker are present, and stay NEEDS-RULE otherwise.
- **N04 (30-deep chain).** The contract is one removed root: the collector collects the
  root and the counter reinserts it; the descendants come with it. The card now reports
  `rootExt` and `chain=30/30` instead of `inserted/30`. Per-node insertion counts are not
  the contract, so `ext=3/30` from the old run was a lab counting artifact.
- **M01 (retry stop).** The real build inserted the round-1 probe 6 times: the counter's
  own observer reinserts a removed probe once, then the pending-probes collector retries
  up to `PENDING_PROBES_MAX_ATTEMPTS=5` more. The ledger records each insertion once, so
  this is a real count, not a lab double count. The card keeps the FAIL and names
  `6 insertions observed, expected 2–5 per PENDING_PROBES_MAX_ATTEMPTS`.
- **Marker normalisation.** `@property --adguard-hit { initial-value: '' }` makes an
  unmarked element return the literal `''`; the harness now strips surrounding quotes
  and whitespace so `''`, `""` and blanks are empty. E08 (child not inherited) and E07
  (pseudo marker) stop producing false positives; the pseudo marker is still reported
  separately.
- **S03 (optgroup).** The final index differs from the A baseline because the page itself
  removes the optgroup holding the selected option; the probe adds no damage.

## Troubleshooting

| Symptom | Check |
|---|---|
| Badge says *not detected* | Statistics setting on? Filtering Log open? Page reloaded after the change? Correct host? Within 30 s of load? Site allowlisted (MV3)? |
| All scenarios NEEDS-RULE | Rules not added, wrong host, or not saved/reloaded. Use `Copy ALL rules (62)` in the page's "Before you run" card or the hub Copy buttons. |
| Rules added but no marker | Filtering Log shows the rule hitting? ExtendedCss rules use `content`, not `--adguard-hit`. Static filters may need a reload. |
| Frame scenarios have no child canary | The frame URL is blocked or the child page is missing; serve the whole folder. |
| "localStorage unavailable" | Private mode, blocked storage, or a `file://` origin without storage permission. Results still render for the current load. |
| A01 says SETUP | The control is hidden, so filtering is still on for this page. Pause protection or allowlist this origin, reload, and run again. |
| A01 says NO ACTIVITY | Expected with an allowlisted origin or statistics off. It is not proof the statistics setting is off; it is the honest silence state. |
| Button says "Reload to run again" | Expected: one passive run per page load. Reload. |
| Mobile layout scrolls sideways inside a table | Expected: the summary table has its own scroll container; the page itself does not overflow. |

## File list

| File | Role |
|---|---|
| `index.html` | Hub, counter status, E01–E13, summary, overall verdict, links, rules |
| `csshits-forms.html` | S01–S08, S27, S28, S31; placeholder Phase A evidence |
| `csshits-css.html` | S10–S15, S22, S30; visual refutations and A-rm |
| `csshits-dom.html` | S16, S16b, S17–S21, S23–S24, S29, N01–N05; guards and ordering |
| `csshits-mechanics.html` | M01–M06; retry stop, cap, batching, timeout, guard, body note |
| `csshits-frames.html` | F01–F05; child protocol, srcdoc/about:blank findings, frame hit |
| `csshits-frame.html` | Frame child; own canary/ledger/protocol, no globals |
| `csshits-modern.html` | H-SPA1 … H-IME; SPA, caret, selection, scroll, fullscreen, observers |
| `csshits-allowlist.html` | A01; allowlist / pause protection, control rule, rule-free canary, select reset |
| `assets/lab.css` | Shared tokens and components (light theme only) |
| `assets/lab.js` | Shared harness: ledger, canary, phases, waves, sampler, verdicts, storage, hub |
| `README.md` | This document |
| `.nojekyll` | Disables Jekyll processing on GitHub Pages |

Every lab page loads `assets/lab.css?v=13` and `assets/lab.js?v=13`, then one inline
script. The only global is `window.__csshc`; it exposes `define`, `run`, `runAll`,
`stop`, `report`, `summary`, `publish`, `clear`, `readPage`, `readAll`, and
`state()`, plus `noteDetected(via)` for a child-frame canary. The frame child page loads
only the CSS plus its own inline script and exposes no globals.

## Status

All eight pages are implemented: the hub and E01–E13, forms, CSS, DOM, mechanics, frames,
modern, and allowlist, plus the frame child. Each page has its own raw canary, one passive
run per load, a page-level rules block in its top setup card, fixed-pool event log, and
page-report JSON. The frame child owns its own canary/ledger/protocol and exposes no
globals. Nothing outside this repository is modified.

When the counter is off, every result is NOT DETECTED, NEEDS-RULE, SKIP, INFO, SETUP, or
NO ACTIVITY; the measured runtime includes the 3 s canary wait, so it can exceed the
nominal table time. M04 deliberately waits about 31 s for the collector timeout; H26 is a
post-run interactive card and is SKIP until clicked.

S01 and S27 use the corrected placeholder sequence: remove “Loading…”, append A–D and
select C, then reinsert the placeholder at position 0 and remove it. Phase A records
`pre` (idx 2), `during` (idx 0, placeholder selected) and `after` (idx 0, A selected);
Phase B reproduces it with the real probe and only FAILs when the counter is detected.

Counter facts verified against `css-hits-counter.ts` and
`pending-probes-collector.ts` in `AdguardTeam/tsurlfilter` at
`tswebextension-v7.0.1` (same semantics on master as of 2026-12-07; see the lab's
research notes).

No license is declared yet; this is an internal AdGuard QA lab.
