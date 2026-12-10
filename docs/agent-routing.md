# Agent routing — which model does what

**Purpose:** base document for splitting work across our subscriptions (Claude, ChatGPT/Codex, Mistral Education plan — used only for the GLM and DeepSeek models it hosts). It learns: after each delegated task, add a line to the results log and adjust the routing table when the evidence says so.

**Owner of this file:** the orchestrator (Claude Opus). Update it at the end of each sprint at the latest.

## Roles

| Role | Model / tool | Use for |
|---|---|---|
| Orchestrator / project manager | **Claude Opus** (Claude Code) | Owner (2026-11-11): act as project manager and delegate by default. Plans, splits work, delegates, merges results, decides. Does the hard parts itself: delicate backend, security, integration, browser/Playwright, computer use. Final word on every change. |
| Complex implementation (peer) | **Codex `gpt-6.1-astra`, effort medium** | Hard features or refactors when Opus is busy orchestrating. Expensive: only for genuinely complex work. |
| Standard implementation | **Codex `gpt-6.2-sol`** (default) / `gpt-6.1-sol` | Workhorse of v3.1 (8 tasks, A/B). **high** for backend or multi-layer work (≈200–250k tokens); **medium** for 1–2 file UI changes (high spent 116k on a header button). Cannot run Playwright: Claude runs E2E after it. |
| Easy / mechanical work | **GLM-5.3 Flash** or **DeepSeek V4.1 Flash** (via Vibe) | Renames, copy edits, small tests, boilerplate, docs touch-ups. Compare both in the log. |
| Medium work / third auditor | **GLM-5.3** (via Vibe) | Single-file features; independent read-only reviews (different family from Claude and GPT). |
| Images and visual review | **Codex `gpt-6.1-terra`** / **ChatGPT** | Image generation, reading screenshots, visual critique. |
| Auditor (non-Claude, non-GPT) | **Gemini 4 Neon** (`gemini-4-neon-high`) via `agy`, **default mode** (no `--mode`), brief says "never edit" | Read-only reviews of Claude or Codex code; finds real bugs (v3.1: grade A on 3 audits). Third auditor after Mistral ends. |
| Frontend + E2E in one loop (non-Claude, non-GPT) | **Gemini 4 Hydrogen** (`gemini-4-hydrogen-high`) / **Neon** via `agy`, default mode | Best choice when the task needs Playwright: agy opens ports, so the agent runs its own specs and closes the loop (v3.1: Hydrogen A ×3, Neon A ×3). Neon for UI judgement, Hydrogen for rules/fixes. |
| Design proposals | **Gemini 4 Argon** (`gemini-4-argon-high`) via `agy` | Read-only designs and decision memos (v3.1: two-markets and Post shipping, both A). **Weekly pool is small**: one design + a few tasks used 100 % of a week. Never long Playwright loops. |
| Extra Claude capacity | **Opus 5.5 / Sonnet 5.5** via `agy` | Tiny Claude-group quota (429 after 4 min on 2026-11-20). Only for short scoped work; never as the main implementer. |
| Last resort (temporary) | **Claude Fable 5.2** (Agent tool, `model: "fable"`) | **Only for problems no Opus subagent or Codex sol can solve** (owner, 2026-11-11). Available until Saturday 2026-11-14. Counts as Claude for the cross-LLM rule. |
| Visual / UX audits, test fixing | **Claude Opus subagent** (Agent tool, `model: "opus"`) or Codex sol | Opus can run Playwright and read screenshots; Codex sol for code audits and implementation. |

**Codex is not available since 2026-12-05** (owner: "ya no pago Codex, usa Gemini"; the CLI answers "model is not supported when using Codex with a ChatGPT account"). Every Codex row above is history: implementation stays with Claude and its subagents, and the cross-LLM review of Claude's code goes to Gemini 4 Neon via `agy`.

Constants that do not change:
- Process and test tiers: `docs/reglas-aprendidas.md` §0.1 (quick checks per edit, changed specs per block, full suite once per version in CI).
- **Cross-LLM audit:** the reviewer is never the model family that wrote the code. Claude code → Gemini (agy) audits; Gemini code → Claude audits.
- Codex cannot open ports: Playwright and the browser always run on Claude.
- Mistral's own models (Large 4, Medium) are **not used** (owner: not good enough).
- Nobody pastes secrets into prompts or chat. Each CLI uses the login stored on this Mac.

## How to call each one

```bash
# Codex (implementation)
codex exec -m gpt-6.1-sol -c model_reasoning_effort=high -s workspace-write "<task>" < /dev/null
# Codex (audit, read-only)
codex exec -s read-only -m gpt-6.1-sol -c model_reasoning_effort=medium "<review brief>" < /dev/null
# GLM / DeepSeek through Vibe (read-only: only read tools). Models: glm-5-3 | zai-glm-5-3-flash | deepseek-v4-1-flash
PATH="$HOME/.local/bin:$PATH" vibe --trust --model glm-5-3 --enabled-tools read_file --enabled-tools grep \
  --max-turns 60 --time-limit 1500 -p "<brief>" < /dev/null
# For implementation drop --enabled-tools and add --agent accept-edits (still review the diff afterwards).
# Gemini / Claude through Antigravity (`agy models` lists ids; updated 2026-11-20)
#   gemini-4-neon-{low,medium,high,xhigh}      planner / auditor
#   gemini-4-hydrogen-{low,medium,high,xhigh}  fast executor
#   gemini-4-argon-{low,medium,high}           older
#   gemini-pro-orchestrator-neon | gemini-pro-orchestrator-g1-pro   plan with Neon/Argon, execute with Hydrogen
#   claude-opus-5-5-{low,medium,high} | claude-sonnet-5-5-{low,medium,high}   Google quota, counts as Claude for cross-LLM
#   gemini-3.8-flash-{low,medium,high}         superseded
# Audit (read-only, diff pasted in the prompt; this is the proven pattern):
agy --model gemini-4-neon-high -p "<review brief with diff; never edit>" --print-timeout 1500s < /dev/null   # no --mode: plan mode denies commands
# Implementation: default mode (NO --mode flag) works headless since 2026-11-20; accept-edits auto-denies tools:
agy --model claude-opus-5-5-high -p "<task>" --print-timeout 0s < /dev/null
# Codex credits: smoke-test first; the ChatGPT plan returns "You've hit your usage limit … try again at HH:MM".
codex exec -s read-only -m gpt-6.1-sol -c model_reasoning_effort=low "Reply with just OK" < /dev/null
```

Every brief says: files/area, what done looks like, and "do not edit" for audits.

## Plantilla de encargo (brief template, 2026-11-12)

Every brief is short and contains exactly:
1. **Goal** in one or two sentences, with the owner's words when they matter.
2. **Read first:** `AGENTS.md`, `docs/reglas-aprendidas.md` (+ `docs/design-system.md` for public UI).
3. **Files you may edit** (explicit list) and "do not touch anything else; other agents work in parallel".
4. **Done means:** the concrete behaviour, plus "update the E2E assertions for what you changed and run that spec on one project with `PW_PORT=<own port>`".
5. **Verify:** `npm run check` (+ `./mvnw test -Dtest=…` for backend); captures only of the screens you changed, at 360 and 1280 px, and look at them.
6. **Report in ≤ 250 words:** files, decisions to confirm, command results, capture paths. Do not commit. Never run the full suite.

## Learning loop

1. Before delegating, pick the model from the routing table.
2. After it finishes, Opus checks the result (diff, tests, verified findings) and adds **one line** to the log below.
3. Score: **A** usable as is · **B** needed small fixes · **C** needed rework · **F** discarded. For audits, also count real findings vs false positives.
4. Each sprint, review the log. If a model gets ≥2 C/F results in one task type, move that task type to another model. If a cheaper model gets A/B consistently, move work down to it. Record each change under "Routing changes".

## Results log

| Date | Task type | Model | Score | Notes |
|---|---|---|---|---|
| 2026-11-06 | Read-only review (small TS file) | Mistral Vibe (default model) | B | 3 plausible findings on `pickupTimes.ts`, unverified. Owner dropped Mistral's own models. |
| 2026-11-06 | Smoke test (one-line summary) | GLM-5.3 / GLM-5.3 Flash / DeepSeek V4.1 Flash | A | All three answered correctly headless. |
| 2026-11-06 | Multi-layer UI fix (public mobile: scrolling, 4-step /buy, single name) | Codex gpt-6.1-sol high | B | Root cause right; Claude review found 3 P1 (name field could not be emptied, two name inputs, legacy back names); E2E 132/132 on WebKit phones after fixes. |
| 2026-11-06 | Fix list from review (10 items, front + back) | Codex gpt-6.1-sol high | B | All 10 done, backend 107 tests; left 117 E2E failures (axe contrast after layout change, stale specs) for Claude to find. |
| 2026-11-06 | Read-only review of Codex diff | Claude subagent (general-purpose) | A | 10 findings, the 3 P1 confirmed real. |
| 2026-11-06 | Staff UX overhaul + sales list + painting hours (front + back + V11) | Codex gpt-6.1-sol high | B | Finished code and tests (backend 119) but hit the ChatGPT usage limit while writing docs; 234k tokens. Split big briefs in two next time. |
| 2026-11-06 | Read-only backend/front review (Vibe) | GLM-5.3 | B | Run 1 stopped at 30 turns with no report; run 2 (60 turns, narrow file list) gave 3 P2: 2 real (NUL in search, inexact quarter-hour check), 1 false positive (N+1 already batched). |
| 2026-11-06 | Same read-only review, for comparison (Vibe) | DeepSeek V4.1 Flash | C | Finished in one run (60 turns). 7 findings: 1 real P2 (sales ?page past the end), 1 by-design (review orders not in Unpaid), 5 false positives (N+1 already batched, string deps, per-item undo exists, exact float for quarters, over-limit warning lives in Agenda). GLM-5.3 stays the third auditor. |
| 2026-11-06 | Fix 40 E2E failures + 2 Agenda rule violations | Codex gpt-6.1-sol high | B | 40 → 6 (3 stale snapshots, 1 old test contradicting its new item-level filter, fixed by Claude). Good per-test diagnosis (most were weekday-comma selectors). Missed on review: pay button broke mid-word at 360px, repeated pet name and colour word on the review card, `<html lang>` always `en`. |
| 2026-11-06 | Staff phone polish (5 defects from Claude's 360px screenshots) | Codex gpt-6.1-sol high | B | All 5 done, 690/693 E2E first run (1 load flake). Claude's screenshot review found 2 regressions: `StaffText` split dates ("Sat, 28 / Nov") and inventory swatch as a lone header; fixed by Claude. |
| 2026-11-07 | Public /buy and /form vertical rhythm (owner: odd spacing, big gap at form end) | Codex gpt-6.1-sol high | B | Rhythm 8/24/32 px, duplicate heading removed, review row fixed; looked right in real-phone captures. Missed: hover preview showed a phantom choice after a layout shift (journey-deep failed), fixed by Claude. |
| 2026-11-08 | Backend invoices + delivery window (V8, outbox, tests) | Codex gpt-6.1-sol high | B | 103 tests green; GLM audit found real gaps (placeholder seller data would be e-mailed, unbounded retries), fixed by Claude. `--full-auto` no longer exists: use `-s workspace-write`. |
| 2026-11-08 | Multi-ornament UX redesign (/buy, /form) | Codex gpt-6.1-sol high | C | Built to brief, but Claude's screenshot review found the list pushed the editor off the first phone screen with one ornament, a duplicate heading and an empty desktop column; reworked by Claude (list only with 2+), 12 specs adjusted. |
| 2026-11-08 | Public UX writing pass + thanks page + 1–5 scale (GLM via Vibe, accept-edits) | GLM-5.3 | B | Good first-person German copy with a before→after table; could not run node/npm in Vibe (approval denied), so code was unbuilt; 2 spec breaks and hard-coded scale labels fixed by Claude. |
| 2026-11-08 | Read-only audit of invoice backend | GLM-5.3 | A | 5 findings: 3 real (placeholder data, retry cap, retention conflict), 1 false positive (lock contention), 1 design note. |
| 2026-11-08 | iOS Safari bars + document scroll (Codex D) | Codex gpt-6.1-sol high | B | Moved public pages to document scroll and a CSS sticky action bar (needed for Safari glass); left 8 failing specs, one with a wrong radio-group boundary and one asserting a no-scroll Home that HEAD never met. Did not find the toolbar tint cause. |
| 2026-11-09 | Safari 26 toolbar band diagnosis (read-only, web research) | Codex gpt-6-astra medium | A | Found the real mechanism in WebKit `LocalFrameView::fixedContainerEdges`: viewport-sized fixed layers are sampled unless their z-index is negative. Claude verified in the WebKit source and applied it (backdrop −2, snow −1, shell `isolation`); pixel-identical in WebKit on every public screen. |
| 2026-11-09 | Same diagnosis, in parallel | Codex gpt-6.1-sol high | B | Correct mechanism and sources, but proposed a speculative sticky-probe workaround instead of the source-level exclusion. |
| 2026-11-11 | Public loader rewrite (single component) | Gemini 3.8 Flash via `agy`, accept-edits | F | Two headless runs made no edits: every shell call (even `ls`) was auto-denied; `--settings` allow rules like `command(ls *)` did not match. Only `--dangerously-skip-permissions` works, which Claude Code's safety classifier blocks. Reassigned to GLM-5.3. Use agy for read-only reviews only until a safe allow-rule syntax is found. |
| 2026-11-11 | Public loader rewrite (OrnamentLoader screen/inline + shared PetBauble) | GLM-5.3 via Vibe, accept-edits | B | Clean, in scope, compiled first time. Claude's screenshot review: the screen caption sat on the pale lower sky and was unreadable; moved under the baubles. |
| 2026-11-11 | Read-only audit of the GLM loader, diff pasted in the prompt (`--mode plan`, no tools) | Gemini 3.8 Flash via `agy` | B | 3 findings: 1 real (duplicate `aria-label` on the live region), 2 false positives (claimed Safari cannot parse `min()` inside `clamp()`; `100lvh` gap already covered by the html sky). Pasting the diff avoids the shell-permission problem. |
| 2026-11-11 | Fix stale E2E after the /buy redesign + full suite (6 projects), build, lint, node tests | Claude Fable 5.2 (subagent) | A | 8 failures fixed, all test-side, each with a clear cause (incl. a wrong `.first()` locator, not an app bug); 462/470 then only `design.png` snapshots left; node stub selector fixed. Claude regenerated and reviewed the snapshots. |
| 2026-11-11 | Pixel audit of /buy step 1 | Claude Fable 5.2 (subagent) | F | Hit the 5-hour rate limit after capturing; stopped by Claude when the owner restricted Fable to last-resort use. Reassigned to an Opus subagent. |
| 2026-11-12 | Pixel audit of /buy step 1 (8 widths × DE/EN, 311 captures, measured) | Claude Opus subagent | A | 20 defects with px evidence and fixes (duplicate ornament naming, EN truncation, chip wrap, low-contrast add button, misaligned desktop actions, bold-weight layout shift…) and the root cause of the failing speed test (remount detached the observed node). Best visual audit so far; use Opus for visual audits. |
| 2026-11-12 | Pixel audits of /buy delivery+review+thanks and /form+Track+Home | Claude Opus subagents (2, parallel) | A | 21 and 25 defects with px evidence; caught a wrong Track label ("not personalised" for named ornaments). Parallel agents shared port 5199; one switched to a temporary port by itself. |
| 2026-11-12 | Three batches of public UI fixes from those audits (20 + 21 + 25 items) | Codex gpt-6.1-sol high | B | All items implemented, tsc/lint clean, ~150k tokens per batch. Opus cross-review found 10 real regressions (review Back flicker loop, Track address fields lost spacing, focus lost on Track miss dialog, photo remove target over the add tile, staff HelpTip changed despite the brief, colour label bug surfaced) and the full suite showed 9 failing specs. |
| 2026-11-12 | Cross-review of the Codex batches (read-only) | Claude Opus subagent | A | 10 findings, all concrete with failure scenarios; hit the 5-hour limit once and resumed. |
| 2026-11-12 | Pre-release security review (read-only) | Claude Fable 5.2 (last resort, owner-requested) | A | Found the release blocker nobody else saw: the branch had diverged from release/v1.1 in production (conflicting V8, missing V9–V11 and checkout-abuse caps), plus an unauthenticated e-mail relay (H2), waitlist mail abuse, webhook memory DoS, IPv6 rate-limit bypass, staff lockout. ~4 minutes, 196k tokens. |
| 2026-11-11 | Read-only audit of the /buy gap fix (`--mode plan`, it also read files itself) | Gemini 3.8 Flash via `agy` | C | 5 findings: 1 real but minor (style cleanup without `finally`), 4 false positives (data-stuck "missing" although verified present, mini ornament "never shown" although a media rule shows it, desktop editor bar, a pre-existing max-height). Use Gemini only as a secondary auditor; verify each claim. |
| 2026-11-11 | Read-only code review of the step-1 polish (Vibe, read tools only) | GLM-5.3 | A | 3 findings, all real and missed by Claude: staff HelpTip panel would sit inline (non-wrapping legend), preview side stayed pinned across Nein/Ja because the local state survived, and a regex lookbehind would break the chunk on Safari < 16.4. Could not read the scratchpad diff (sandbox), so it reviewed the files directly. GLM-5.3 stays the main code auditor for Claude-written code. |
| 2026-11-29 | Read-only backend audit of v3.2.0..main (sales, discounts, painting market) | Codex gpt-6.2-sol high | A | 10 findings in ~8 min, 160k tokens. Confirmed the Sunday blocker on its own (handed-over ornament blocks the painting market switch) and found real money-reporting gaps (one payment method per order, no refund entry, invoice reuse after two price changes). None false on verification. |
| 2026-11-29 | Read-only frontend audit of the stall sale flow | Gemini 4 Neon high (agy) | A | 10 findings. Found what Claude missed: nav "New sale" (`?fresh=1`) dropped a created order with no dialog, the idempotency key replayed the first order after an edit, a stored order survived a calendar placement. Two mock-parity notes were minor. |
| 2026-11-29 | Read-only audit of the stall-fixes diff (90 KB pasted: Agenda, handoff change, photos, Make room preview) | Gemini 4 Neon high (agy) | A | ~4 min. 6 findings, all real and fixed before deploy: paint screen dropped to an error on a failed market-day load (high), double-send on Make room confirm, preview taking the schedule lock and skipping the stall check, handoff change guards, ready-made pickup hour, epsilon at the pickup hour. |
| 2026-11-29 | Staff note per ornament (migration, endpoint, New sale, order and paint pages, tests) | Claude Opus 5.5 high (Agent tool, own worktree) | A | ~19 min. Caught on its own that the customer form reused the staff DTO and split `customerItem`; 369 backend tests, e2e green; merged without conflicts. |
| 2026-11-29 | Same-day stall rule limited to today (backend rule, New sale rules, mock, six test files) | Claude Opus 5.5 high (Agent tool, own worktree) | A | ~27 min. One-line rule change plus careful test rework; merged without conflicts. Two briefs in parallel with disjoint files and own PW_PORT worked. |
| 2026-11-29 | Remove the 15-minute handling gap before pickup (backend, New sale rules, mock, five test files) | Claude Opus 5.5 high (Agent tool, own worktree) | A | Cut off mid-run when the Mac lost its network; resumed with one SendMessage and finished from its uncommitted edits. 372 backend tests, 207 e2e green. Left Make room unchanged with a clear reason. |
| 2026-11-29 | Frontend fixes from the incident and both audits (New sale leave/change, Agenda move pickups, cancelled form, key signature) + E2E | Claude fork (same model as the orchestrator) | B | All items done with tests, 448k tokens, 18 min. Orchestrator review found the nested confirmation dialog pinned to the bottom edge (grid child inside the settings dialog); fixed with a portal. |
| 2026-12-01 | MCP tools to move a paint session, change a delivery and list late sessions; pickup ↔ Post switch and Post on any working day in `changeItemHandoff` (backend + tests) | Claude Opus 5.5 high (Agent tool, own worktree) | A | ~18 min, 275k tokens. Took a scope addition by message mid-run without losing the first part; previews run the real service in a rolled-back transaction; 382 backend tests green; merged without conflicts with the frontend done in parallel by the orchestrator. |
| 2026-12-01 | Review of the frontend diff (late sessions, Move to any day, delivery dialog), 48 KB pasted in the prompt | Gemini 4 Neon high (agy, read-only) | A | ~20 min this time (4 min on 29 Nov). 11 findings, 8 real and fixed: a session started on a past day could not move, the dialog opened on a market with no usable day, hours past 24:00 late at night, stale delivery right after saving, a start off the quarter-hour grid, pickup hour before the moved session, silent kind change in a multi-ornament parcel, 30-day Post window. |
| 2026-12-01 | Rewrite the Playwright tests of the QR form for the one-screen version (form.spec.ts and seven other specs), while the owner kept changing the layout | Claude Opus 5.5 high (Agent tool, own worktree) | A− | Took four scope messages mid-run and merged the moving branch each time; kept every old case and added tests for what replaced the removed step; found a /buy test broken by the shared name limit and a Track price cut off at 200% text. Long: ~4 h wall time, 341k tokens, because the layout changed four times under it. Could not run the 10 WebKit phone sizes (browser not installed locally). |
| 2026-12-01 | Two reviews of the one-screen QR form (72–81 KB diff pasted in the prompt): defects, then security and privacy | Gemini 4 Neon high (agy, read-only) | A | ~15 min each. Defects pass: 11 findings, 9 real and fixed with tests (saved letter limit not re-read on a weak connection, error off screen when the field already had focus, valid style depending on stylesheet order, tick hiding the postcode, stale server error, heading outline, tile not scaling with text, stretched narrow names, wrong 'saved' lead, Enter sending early). Security pass: clean on injection, data exposure, token handling, server and cross-order access; one low finding (config retries without jitter), fixed. |
| 2026-12-05 | Review of the photo fix (redraw before any size check, server limits, messages), 57 KB diff pasted in the prompt | Gemini 4 Neon high (agy, read-only) | A | First try failed: it could not read the diff from a path outside the workspace, so the diff went into the prompt. ~1 h wall time (slow day). Verdict "not safe to ship" with 6 findings, all real and fixed with tests: Tomcat refuses more than 50 parts per request and long file names with the same 413 "too large" (found by reading Spring Boot's defaults; no MockMvc test can see it), the container's per-file limit equal to the application's, /buy losing the focus of a photo error with six photos, /buy's Continue live while a photo is read, the decoded bitmap not released and the size ladder stopping on a failed encode, and a photo error always pinned to the first ornament. The Codex attempt before it failed: plan no longer paid. |
| 2026-12-05 | Review of Left to paint, the day counters and the connector's stock sale (60 KB diff pasted in the prompt) | Gemini 4 Neon high (agy, read-only) | A | ~25 min. Verdict "safe to ship"; 4 findings, all real and fixed with tests: a stall chosen under "Pickup market" was forgotten by the day chip while another day was open (chip 2, screen 5), the "Left to paint · N" button did not refresh on a change of day, `next_free_stock_piece` could offer one of the ten seeded pieces whose photo ships with the app, and a reference photo that failed once stayed a swatch after a refresh. No findings on the sale tool (stall, price, double sale, confirm step). |
| 2026-12-06 | Second review before deploying: whole diff production → final commit (photo fix, Left to paint, counters, connector), 105 KB pasted in the prompt | Gemini Orchestrator (Argon) (`agy --model gemini-pro-orchestrator-argon`, read-only; the only Argon entry in `agy models` now) | A | ~12 min. Verdict "safe to ship", no findings in Left to paint or the counters, no migration needed. 5 findings, all real: the host Caddy limit (60 MB) is below nginx/Tomcat (64 MB) and fallback originals could pass it; file names over 200 characters refused with a vague message; photo reads running in parallel across ornaments and a pick dropped silently in `/buy`; base64 round trip of fallback originals (memory); connector confirm not bound to its preview. The first three fixed with tests the same night, the last two in `tasks/todo.md`. |
| 2026-12-08 | Review of the form-return branch (phone remembers its form, Home leads back, Track link, photo read deadlines, native picker tap, stuck-picker hint), diff pasted in the prompt | Gemini 4 Neon high (agy `--mode plan -p`, read-only) | A | First run came back empty: it tried a tool call and headless mode cannot approve one, so the prompt now says "text only, do not call any tool" at the top and at the end (no `--dangerously-skip-permissions`). Second run: verdict "not safe to ship", 11 findings, 9 real and fixed with tests: Home bounced back to the form from the form's own logo link; endless redirect when sessionStorage reads but cannot write; the unsent link of a cancelled order took over after the newer order was sent (the very flow of 6 Dec); a form closed or sent from another device stayed "pending"; the 40 s limit did not stop the photo's work (two decodes at once on a retry); stuck-picker hint on an impatient double tap; focus left on the aria-hidden input after cancel; `readFormToken` ignored a staff session; timers slowed by Low Power Mode stretched the limit; singular copy for several photos. Declined with reasons: a 48–72 h life for unsent links (it would strand the customer who fills the form days later, the owner's own complaint) and aborting an in-flight read on bfcache restore (a frozen read usually finishes on return; the deadline covers the rest). Its guess at the cause on the customer's phone matched ours and is equally unconfirmed. Second pass on the fixes (same day, ~6 min): all nine confirmed fixed; two more items, both done (Track kept a stale "change" link when the form closed between two looks at the same order; `:disabled` and `::file-selector-button` shared one CSS rule), and one request to verify that the stop signal really reaches the photo reader (it does: both adapters pass `photoFromFile` itself; an E2E now asserts the aborted signal). It did not catch that Track forgot a stored link on any 404; an existing E2E did. |
| 2026-12-09 | Review of `fb77a54` before the deploy (Track contact as a title and two buttons, picker hint removed), diff pasted in the prompt | Gemini 4 Neon high (agy `--mode plan -p`, read-only) | A | About 6 minutes. Verdict "Safe to ship". One real defect, fixed: the Instagram gradient was sized to the padding box and wrapped the opposite colour into the 1px transparent border (`border-box` added). One nit applied (transparent outline on focus for forced colours), two not applied (`.noBreak` is still used; the gradient hover does not animate, harmless). PhotoTiles after the removal, link security and contrast checked clean. |
| 2026-12-09 | Review of the painting-mode branch (bars over the photo that step away, tap/edge/keyboard reveal, Netflix-style zoom slider, chips), 80 KB diff pasted in the prompt | Gemini 4 Neon high (agy `--mode plan -p`, read-only, "text only") | A | Verdict "not safe to ship", 10 findings, all real and fixed with tests the same day: a focused button that disappears (Start painting) left a stale keyboard-focus reason that pinned the bars; the second press of a double tap did not cancel the pending single tap (bars flashed mid double tap, a slow double tap failed); focus from a screen reader or a synthetic click on a hidden bar left it hidden (the zoom slider could open over hidden bars); the slider's 400 ms hover close raced the photo's 290 ms tap; Tab out of the slider never closed it; slider drag without button guard, capture try/catch or lostpointercapture; stale photo-ready state and listeners after an error screen; the 64 px edge band taller than the 61 px bar kept hover set; the first-time tip stayed over a revealed bar and changed words while fading; tight E2E timing. Second pass on the fixes (~10 min): 5 confirmed fixed, 5 partly, 3 new bugs in the fixes themselves, all real and fixed with tests that fail on the old code: a mouse release on the slider counted as outside (the slider pops up outside its button's box) and closed it under the cursor; a press inside the open control on something that takes no focus (any button in Safari/iPad) closed it and swallowed the press ("Fit"); a pointer capture that throws left the drag stuck. Also: the hover close re-checks focus and drag when it fires, the tip leaves when a hold reveals the bars. Declined with reason: keeping the bars for a non-`:focus-visible` focus while they are shown (would pin them after every dialog that hands focus back; hidden bars stay reachable and any activation brings them back). |
| 2026-12-10 | Backend endpoint: staff save the customer's details and photos (Send link), own worktree, brief in a file | Gemini 4 Carbon high (agy, default mode) | B | First Carbon run, ~12 min. Shared the code with the customer submit cleanly and wrote 9 good tests (green with FormTrackApiTests). Claude's review found it had changed the customer submit in two places (a Vienna address without a city now refused; unknown or repeated item rows now 400 instead of ignored); restricted to the staff save. Owner, 10 Dec: use Neon or Carbon for coding and audits. |

| 2026-11-12 | Merge production v1.1 into backend-domain (backend/migrations, docs, services and mobile E2E split) | Codex session subagents | B | Implementations integrated; backend 131 green with startup Byte Buddy agent, frontend tsc/lint and 61 Node green. Old optional-name/JSON/header/test seams corrected. Worktree resolved; index staging blocked by sandbox. No independent cross-LLM audit or browser verification claimed. |

| 2026-11-12 | Security implementation: M3/M4/L4 and rate-limit tests | Codex session subagent (inherited model) | A | IPv6 prefix and Track enumeration regressions reproduced before fixes; duration/CAS cleanup, account+client login failures and global pre-lookup Track gate implemented. Focused tests passed; parent verified the full suite (see security fix report). This is implementation, not cross-family audit. |
| 2026-11-12 | Read-only security cross-review attempt | GLM-5.3 via Vibe | — | Blocked before review: app-server initialization closed. No findings or approval produced. |
| 2026-11-12 | Read-only security cross-review fallback (diff supplied, no tools requested) | Gemini 3.8 Flash via Antigravity | — | Blocked before review: localhost bind denied by sandbox; log/crash writes also denied. No findings or approval produced. |

| 2026-11-12 | Read-only security audit of the fixes (rerun launched directly in background) | GLM-5.3 via Vibe | A | All fixes verified by reading; 2 real lows (6×10 MB photos exceed 60 MiB request cap; no global cap on public metrics) fixed by Opus. First run produced nothing because it was launched with `&` + pgrep wait. |
| 2026-11-12 | Post-merge E2E repair (install WebKit, fix stale specs, regenerate snapshots) | Opus subagent | A | Found a real bug (TrackDialog host attached to the loading screen); 715 passed / 2 skipped. |

| 2026-11-20 | Market-stock frontend (multi-file) | Claude Opus 5.5 via `agy` (high) | F | 429 "Individual quota reached" after ~4 min, reset in ~5 h: the Claude model group in Antigravity has a small quota. Use agy's Claude models for short tasks only; reassigned to Codex gpt-6.2-sol. |
| 2026-11-22 | Read-only security audit of the MCP server prototype (diff pasted) | Gemini 4 Neon medium via `agy` | A | ~2.5 min. 5 findings + 2 notes: the key one (connector token valid on all `/api/**`) and 5 other real lows fixed; confirm-gate prompt-injection point valid but accepted. 0 false positives. First real grade for Neon on our code. |
| 2026-11-22 | Same audit, reading the files itself (Vibe, read tools only) | GLM-5.3 Flash | A | ~2.5 min. 6 findings: same key one, plus `state` encoding and orphan sessions nobody else saw; 2 conformance/no-security notes. 0 false positives. |
| 2026-11-22 | Small read-only review of delete_market_day (diff + service method pasted) | Gemini 4 Neon medium via `agy` | A | ~2 min. No real risk found; 1 low TOCTOU note applied anyway. Area-by-area "no findings" made it quick to verify. |
| 2026-11-22 | Read-only review of three MCP tools incl. a payment-recording sale (diff + service methods pasted) | Gemini 4 Neon medium via `agy` | A | ~3 min. 1 real medium (non-boolean `open` reopened the day) + 3 real lows, all fixed; correctly verified the sale transaction and double-sale protection. 0 false positives. |

| 2026-11-20 | Market-stock backend: sales link, JPA entity, V15 FK, 15 new tests | Codex gpt-6.1-sol high | A (pending audit) | 186 tests green, ~9 min, 138k tokens. Claude verified on a PostgreSQL clone: V15 applies after V14, `validate` passes, real sale/double sale/not-painted/stats/cancel all correct. |
| 2026-11-20 | Read-only audit with `--mode plan` | Gemini 4 Neon via `agy` | F | Tried to run a command and plan mode auto-denied it: no output. Read-only audits now run in default mode with "never edit" in the brief. |

| 2026-11-20 | Read-only audit of the Codex market-stock backend (default mode, diff pasted) | Gemini 4 Neon via `agy` | A | 2 findings, both real after Claude's check: lazy proxy id read could load 5 MB photo blobs (stats/bundle/cancel), and inconsistent 400/409 order on stale sold pieces; confirmed the rest of the spec. No false positives. ~9 min; `-p` prints only at the end, so the panel shows no output while it works (normal). |
| 2026-11-20 | Market-stock frontend (picker, Stock, Stats, mock, 4 specs) | Codex gpt-6.2-sol high | pending E2E | build/lint/89 Node green, ~210k tokens, ~20 min. First real 6.2-sol task. |

| 2026-11-20 | 2 backend fixes from an audit (JPA read-only FK column + error-check order) with tests | Gemini 4 Hydrogen via `agy`, default mode | A | Correct, in scope, added a test that the proxy stays uninitialised; found the Byte Buddy agent by itself; 188 tests green, ~8 min. First real Hydrogen code task: good for small scoped backend fixes. |

| 2026-11-20 | iPad photo-first picker + photo on sale/summary/order cards (5 files + spec), ran Playwright itself and took iPad/phone screenshots | Gemini 4 Neon via `agy`, default mode | A | Did exactly what the owner asked; Claude reviewed the 6 captures: big recognisable photos, 3/5/2 columns, code + `Colour · S/M`, photo kept on the sale. agy CAN open ports (ran Playwright on 5251), unlike Codex. ~15 min. Strong at UI work too. |

| 2026-11-20 | Staff nav + agenda calendar-only + block drag + pet photos (front + agenda DTO) | Codex gpt-6.2-sol high | B | Built to brief, 221k tokens; E2E 191/192 on iPad/phone/desktop, but Neon's audit found real iPad touch bugs in the new drag (short move opens the order, Safari scroll steals the hold, no keyboard move) and an unbounded base64 photo cache. |
| 2026-11-20 | Read-only frontend audit (default mode, diff + files) | Gemini 4 Neon via `agy` | A- (pending fix verification) | 9 concrete findings incl. iPad Safari touch-action and pointer-capture details; quality comparable to Codex audits. |

| 2026-11-20 | Read-only design: two simultaneous markets (code places file:line, migration, questions) + stall noise/missing review | Gemini 4 Argon high via `agy` | A | Precise: found V1 already allows a MarketDay per market per date, the pickup market is lost on save, ~15 one-market-per-date assumptions with lines, 4 sharp owner questions. Stall review mostly useful; 1 item contradicted the owner (Pickups tab). Uses Argon's separate weekly quota (0 % before): good home for read-only design work. ~10 min. |

| 2026-11-20 | Nav 2 buttons + 6 audit fixes (LRU blob photo cache, dedupe, mock emit order, Stock refresh, header errors, mobile search close) | Gemini 4 Neon via `agy` | A- | All 8 items done, verified each finding as real, 191/194 (3 = other agent's area), screenshots. Gemini 4 5 h quota went 25 % → 52 % running two Neon tasks in parallel (~25 min each). |

| 2026-11-20 | Agenda round 2: capacity from hours (front+back, no migration), long-press move + keyboard move, titles, bigger photos, code+handoff on blocks, 3 audit fixes, 1 product bug behind a failing test | Gemini 4 Neon via `agy` | A | 190/190 E2E on iPad/phone/desktop, 190 backend; Claude's screenshot check matches the owner's asks. Left minor noise in the deliveries column (queued). |

| 2026-11-20 | Inline piece picker in New sale (remove dialog, specs, screenshots) | Gemini 4 Hydrogen via `agy` | A | Clean, in scope, ran Playwright itself (21/21) and took iPad captures; Claude's check matches the owner's ask. Hydrogen is reliable for scoped UI/backend tasks. |

| 2026-11-20 | Two markets part 1 (V16, ~15 one-market-per-date places, I'm-at stall, Agenda/Deliveries/Track/invoices/shop) | Codex gpt-6.2-sol high | B (pending fixes) | 194 Java tests green; V16 applied on a PostgreSQL clone (HOME-day pickups stay unmatched, by design). Neon found 2 P1 (painting hours from the lowest-UUID stall on overlap dates; edits/deletes strand bookings) + fail-open web pickup. ChatGPT 5 h: 48 % → 71 %. |
| 2026-11-20 | Read-only audit of two-markets backend | Gemini 4 Neon medium via `agy` | A (pending fix verification) | 5 concrete findings with scenarios; listed what it verified clean. Medium effort was enough. |
| 2026-11-20 | Agy start failure | Gemini 4 Hydrogen | — | `failed to start conversation: backend returned an empty conversation id` (exit 0, nothing done); transient, relaunch worked. The wrapper should classify this as failed. |
| 2026-11-20 | Post shipping design (read-only) | Gemini 4 Argon high via `agy` | A− | Sound algorithm and data model; missed the Post tracking link and needed owner corrections (holiday shift, cut-off). |
| 2026-11-20 | Post shipping backend (3 runs: core, final decisions, generic make-room) + merge conflicts | Codex gpt-6.2-sol high | A | 205 → 268 tests; Opus cross-audit found 0 P0/P1, 3 P2. Sandbox blocks PostgreSQL and `git add` (Claude did both). |
| 2026-11-20 | Post shipping public frontend | Gemini 4 Argon high → Gemini 4 Neon high | B+ | Argon ran out of weekly quota mid-E2E; Neon finished, E2E green, 14 screenshots. Selection style misused on an info box (PM fixed). |
| 2026-11-20 | Post shipping staff phase + make-room popup + audit fixes | Gemini 4 Neon high | B | Complete flows, 80/80 specs; Codex audit then found 4 P1 (parcel partial handover, stale handover resend, make-room minutes, mock reservations), all fixed by Neon. |
| 2026-11-20 | Read-only frontend audit (post shipping) | Codex gpt-6.2-sol medium | A | 7 real findings, 0 false positives; 144k tokens. |

## v3.1 retrospective (2026-11-20) — what each model did and what to change

Release v3.1.0 shipped in one day: numbered stock in New sale, staff iPad cleanup, two simultaneous markets,
Gaby-location painting rules, New sale corner cases, Agenda round 3 and Austrian Post shipping (separate session).

| Task | Model | Result | Grade |
|---|---|---|---|
| Market stock backend + V15 tests | Codex 6.1-sol high | 1st try correct; Hydrogen later fixed a lazy-proxy photo load found by Neon | A |
| Market stock frontend, picker | Codex 6.2-sol high | Worked; Neon's audit found real gaps | B |
| Audits (backend, frontend, two-markets) | Gemini 4 Neon high | Real P1/P3 findings, no false alarms | A |
| iPad photo picker, nav/agenda round 2 | Neon high | Clean UI work, ran its own Playwright | A / A− |
| Backend fixes, inline picker, 10 New sale corner cases | Gemini 4 Hydrogen high | Pure rules in `lib/newSaleRules.ts`, 24 own E2E green | A |
| Two-markets design, Post shipping design | Gemini 4 Argon high | Concise, decision-ready, worked examples | A |
| Agenda Gaby-away UI | Argon high | Good UI; missed one label and a count mismatch; **weekly quota ran out mid-task** | B+ |
| Two markets impl, Gaby rules, New sale stepper/Sales/early-paint, Agenda round 3 | Codex 6.2-sol high | Multi-layer, tests green; leaves 1–3 stale E2E selectors each time | A / B |
| Multi-file impl via agy | Opus 5.5 (agy) | 429 Claude-group quota after 4 min | F |
| PM: briefs, corner-case lists, E2E triage, CSS polish, deploy | Claude Opus (Code) | Caught what agents missed (inconsistent counts, small buttons, CI-only separator, lazy image test) | — |

**Token use (from `~/.awg-agents/runs`).** Codex prints `tokens used`; agy does not, so Google runs are measured
only by the quota % in the panel.
- Codex 6.2-sol high: 115k (header button), 131–151k (backend passes), 215–254k (multi-layer rounds), 240k
  (Post backend); medium audit 144k.
- Google: the Gemini 4 5-hour pool went 73 % → 88 % across ~10 Neon/Hydrogen runs (heavy UI + Playwright work),
  so a run costs roughly 1–3 % of the 5-hour pool. Argon used 100 % of its weekly pool in 4 runs.

**Neon as a coder (owner, 2026-11-20):** Artificial Analysis ranks Gemini 4 Neon close to Opus 5.5, and our
evidence agrees: Neon coded the iPad picker, nav/agenda round 2 and most of the Post staff phase (A/A−).
**Neon becomes a main implementer next to Codex 6.2-sol**: Neon for frontend and full-stack UI work that needs
Playwright, Codex for backend-heavy logic; each audits the other (different families). Watch the shared
Gemini 4 5-hour pool; when it passes ~80 %, route to Codex.

**Weekly budget rule (owner, 2026-11-20).** After the v3.1 day: Claude week 25 % (day 1 of 7), ChatGPT week
37 %, Argon week 100 %, agy Opus/Sonnet week 84 %. At that pace all three subscriptions hit their weekly limit
early. From now on:
- **Daily target ≈ 14 % of each weekly pool**; the panel shows it. Past that, only urgent work.
- **Audits once per feature/version, at the end**, scoped to the diff, not after every task. Only for backend,
  security, money, migrations or shared flows (see proportional-review). Small UI changes: E2E + the PM's visual
  check, no audit.
- **Cheapest capable auditor:** Neon (≈1–3 % of the Gemini 4 5-hour pool) before Codex (≈140k tokens per audit).
- **Codex effort medium by default**, high only for backend/multi-layer.
- **The PM (Claude) spends less:** short messages, few screenshots, agy agents run Playwright, compact the
  context early instead of carrying long sessions.

**Routing changes from this evidence**
1. **Frontend tasks that need E2E → Hydrogen/Neon via agy first** (they run Playwright themselves). Codex for
   backend and multi-layer logic. This removes most of the Claude E2E-triage tokens.
2. **Codex effort by size:** medium for ≤2-file UI tweaks, high for backend/multi-layer. Astra not needed in v3.1.
3. **Argon = designs only**, at most one per day; its weekly pool is the scarcest resource.
4. **agy Claude models are not a workhorse** (tiny quota). Inside other sessions, Opus subagents only for short
   cross-reviews of Codex code; ask sessions to follow this file.
5. **One Playwright run per machine at a time** (or `PW_WORKERS=3`): parallel runs from several agents plus a
   nearly full disk produced 8–23 false failures. Clean `test-results/` and keep ≥15 GB free.
6. **Geometry tests (wrapping, orphan separators) are only trustworthy in CI** (Linux fonts). Push and read
   e2e-quick before calling a UI change green.
7. **Every flow brief carries a corner-case list written by the PM** and "update the E2E selectors you change"
   (owner, 2026-11-20). Stale selectors were the most common failure.
8. **Separate session per big feature** (Post shipping) worked: own worktree, merged after the release commit.
   Give that session the routing rules and the disk/Playwright limits in its background.

**Quota picture at release time:** ChatGPT 5 h 0 % / week 36 %; Gemini 4 5 h 88 %; Argon week 100 %;
agy Opus/Sonnet week 84 %; Claude 5 h 0 % / week 8 %. Binding limits were Google's weekly pools and the ChatGPT
5-hour window, not Claude's weekly budget.

## Routing changes

| Date | Change | Reason |
|---|---|---|
| 2026-11-20 | v3.1 retrospective (section above): agy Gemini for frontend+E2E, Codex effort by size, Argon designs only, one Playwright at a time, CI is the judge for geometry tests | Evidence from 15 delegated tasks in v3.1 |
| 2026-11-20 | Why Google runs failed, and the fix: (1) `--mode plan` and `--mode accept-edits` auto-deny every shell command headless unless `permissions.allow` has a `command(...)` rule — that caused the Hydrogen, 3.8 Flash and Neon failures; (2) Opus/Sonnet in agy hit the small Claude-group quota (429). **Default mode (no `--mode`) lets Gemini 4 Hydrogen and Neon run commands and edit headless**: both fixed a failing test file end to end. Use default mode for implementation and audits (audits say "never edit" in the brief) | Owner wants Google to write code too |
| 2026-11-20 | New Codex models `gpt-6.2-sol` and `gpt-6.2-astra` answer on the ChatGPT plan (`gpt-6.2-terra` is rejected). Trial plan: 6.2-sol for audits and standard implementation next to 6.1-sol (compare in the log); 6.2-astra only for genuinely hard problems. Google models get graded task by task: Gemini 4 Neon = auditor, Hydrogen = small scoped implementation, Opus 5.5 via agy = multi-file implementation | Owner: try the new models and learn what each does well |
| 2026-11-20 | `agy` can implement headless in the **default mode** (no `--mode`): smoke test ran `ls`, `node`, `./mvnw` and wrote files in the repo. `--mode accept-edits` was the blocker; `--mode auto` is not available on this account. Claude Opus subagents (Claude quota) are replaced by Opus 5.5 / Gemini via `agy` (Google quota) for implementation; Claude Code stays orchestrator and Claude auditor | Owner: save Claude tokens, Claude only reviews |
| 2026-11-11 | Fable 5.2 only as a last resort; visual audits and test fixing go to Opus subagents, code to Codex sol (credits back after 19:53) | Owner's decision; Fable also hit its 5-hour limit mid-audit |
| 2026-11-11 | Gemini via agy: no headless implementation (permission prompts cannot be answered and full auto-approve is blocked). Use it as a read-only auditor with the diff pasted into the prompt and `--mode plan` | Two runs with zero edits; the pasted-diff audit worked |
| 2026-11-11 | Opus works as project manager and delegates by default. Gemini 3.8 Flash (agy) joins as implementer/auditor; Fable 5.2 for heavy load until 2026-11-14; Codex only when the smoke test shows credits | Owner's decision; Codex hit the ChatGPT limit |
| 2026-11-06 | Initial table; astra moved to medium for complex work | Owner's decision |
| 2026-11-06 | Mistral's own models removed from routing | Owner: not good enough |
| 2026-11-06 | GLM-5.3, GLM-5.3 Flash and DeepSeek V4.1 Flash added via Vibe | Included in the owner's Mistral plan |
| 2026-11-08 | GLM via Vibe implementation briefs must not rely on running node/npm: Claude builds and tests afterwards | Vibe denied every node/npm call in accept-edits mode |
| 2026-11-09 | Astra model id is `gpt-6-astra` (no `.1`); `gpt-6.1-astra` is rejected on the ChatGPT plan. For browser-engine questions, ask for source-level evidence (WebKit/Chromium code), not blog workarounds | Astra beat sol on the Safari diagnosis by reading WebKit source |

## Setup status

- Claude Code: ✅ (Fable 5.2 available until 2026-11-14)
- Antigravity CLI `agy`: ✅ `~/.local/bin/agy`, signed in. **Upgraded plan on 2026-11-20.** Models: Gemini 4 Neon (low/medium/high/xhigh; planner/auditor, launched 2026-11-18), Gemini 4 Hydrogen (fast executor), Gemini 4 Argon (older), Orchestrator (Neon) and (Argon) (plan with Neon/Argon, execute with Hydrogen), Gemini 3.8 Flash, **Claude Opus 5.5 and Sonnet 5.5 (low/medium/high)** and GPT-OSS 120B. All answered a headless smoke test on 2026-11-20. Claude models via `agy` use Google's quota (saves Claude Code tokens) but still count as Claude for the cross-LLM rule. Quality of Neon/Hydrogen on our code is **untested**: grade them in the log. Whether Hydrogen can edit headless (shell permission block seen with 3.8 Flash) is **untested**.
- **Budget goal (2026-11-20):** spread work across Claude, ChatGPT/Codex (Gaby also uses ChatGPT, so likely a shared quota) and Google so none runs out; keep quality. **Mistral/Vibe (GLM, DeepSeek) ends after November 2026**: from December drop it from the table and give its auditor role to a Gemini 4 model.
- Codex CLI: ✅
- Mistral Vibe 3.1: ✅ `~/.local/bin/vibe`, signed in (key in the macOS Keychain). Plan: Education, €127.50/month Vibe Code + €12.75/month API, resets on the 1st; pay-as-you-go **off**.
- GLM-5.3 and GLM-5.3 Flash: ✅ built into Vibe.
- DeepSeek V4.1 Flash: ✅ added by hand to `~/.vibe/config.toml` (`[models.deepseek-v4-1-flash]`, API id `deepseek-v4-1-flash-1017`, public preview). Unknown yet whether it draws from the Vibe or the API allowance — check admin.mistral.ai/subscription after real use.
| 2026-11-12 | Staff price editor UI + mock/HTTP contract (v3.1) | Claude Haiku subagent | A | Clean, in scope; reused the existing euro parser; flagged a lint error caused by another agent. Owner asked to use OpenAI models less this session. |
| 2026-11-12 | Painting days month picker (new component + page) | Claude Haiku subagent | A | Good structure (pure monthGrid helper + 6 tests), listed the E2E specs to update; no visual check (none requested). |
| 2026-11-12 | Full flow + staff UX audit (5 /buy combos, /form, every staff screen, 213 captures) | Claude Opus subagent | A | 1 P0 + 24 P1 + 30 P2, measured; froze a copy of the commit when other agents broke Vite mid-run. Report only via hand-back (subagent Write refused). |
| 2026-11-12 | Staff Statistics page (charts, ranges, mock) + mobile redesign after owner feedback | Claude Opus subagent | B | First version overflowed tiles and was too long on phones (owner caught it); v2 with section filter and overflow assertions fixed it (Sales view 1.4 screens). |
| 2026-11-12 | Small staff P2 batch (8 items) | Claude Haiku subagent | B | 7/8 done; correctly stopped on the item that needed a DTO change; used a negative margin in the More menu (to review visually). |
| 2026-11-12 | Read-only audit of new backend (prices, stats, agenda fields) via Vibe | GLM-5.3 | A | First run 429 (no capacity); second run: 3 real P2 (era surcharge fallback, no price audit trail, V14 untested on PostgreSQL), no false positives. |
| 2026-11-12 | E2E repair after the v3.1 staff/public changes | Claude Opus subagent | A− | Fixed selectors/fixtures and 2 real product bugs (43 px calendar cells, stale editor after a retried save); left the 360×640 deliveries height and 4 snapshots to the PM, correctly. Long run (~60 min) partly due to external CPU load. |
| 2026-11-12 | Read-only cross-audit of the Claude-written v3.1 frontend | Codex gpt-6.1-sol (medium) | A | 4 real P2 (paid total shown as €0.00, stale painting-day editor on reselect, handover dialog still blocked Escape, mock 62 vs 63 dates), no false positives; all fixed. |
| 2026-11-12 | Debug CI-only (Linux WebKit) review-bar failure + flaky staff 401 test | Claude Opus subagent | A | Reproduced in a Linux Playwright container (skopeo when docker pull hung); real product bug (scroll lands 155 px short after a step change while scrolled down), 2-line fix; deflaked 401 test. ~29 min. |
| 2026-11-12 | Public forms: in-flow action bar + steady back-name typing (own worktree) | Claude Opus subagent | A | Found the real jump cause (content inserted above the field on the first letter: side toggle +66 px, tile label line change), removed usePublicActions, added a per-letter scroll test on 11 phones. ~30 min. 7 workers alongside another agent caused false timeouts. |
| 2026-11-12 | Track: remove address editor, add Instagram contact row (own worktree) | Claude Opus subagent | A | Clean removal incl. API contract/mock, shared InstagramLink component, new track.spec; flagged the now-unused backend endpoint instead of deleting it. ~22 min. |
| 2026-11-13 | Fix full-suite public-mobile failures on Linux CI (own worktree, Docker) | Claude Opus subagent | A− | 3 test-only root causes (Linux WebKit isMobile stale scroll offset, Chromium 0.4 px overhang, taps during editor slide-in); 150/150 in the Linux container. Cut by the 5-hour limit once and resumed by message; ~63 min total. |
| 2026-11-16 | Read-only frontend audit: dead code + security | Codex gpt-6.1-sol (medium) | A | 8 findings, all real: form drafts left on the shared iPad (P2), 3 unreachable components, template leftovers, dead helpers and i18n keys, duplicate multipart builder. 98k tokens. |
| 2026-11-16 | Read-only backend audit: security + dead code (Vibe) | GLM-5.3 Flash | B | `glm-5-3` alias no longer exists in Vibe (only the Flash model). 3 P3 security notes (1 applied, 2 by design) and 7 dead-code items: 5 real, 2 kept because tests use them. Could not grep (shell denied), read files instead. |
| 2026-11-16 | Full audit lead: backend/deploy/live-site security review, verification of both audits, clean-up, SEO base | Claude Fable 5.2 (owner-requested) | — | Report in `tasks/audit-results/full-audit-2026-11-16.md`. |

## Agent panel (built 2026-11-20)

A narrow window the owner keeps at the right edge of the screen: model, short title, state, elapsed time; filters Trabajando / Terminados / Todos; click a row for the last 12 log lines.

- Launch every delegated CLI through the wrapper: `node scripts/agents/agent-run.mjs run --name <short> --model "<Model name>" --title "<what it does, Spanish, short>" -- <cli> <args>` (in the background so the chat is not blocked). It records `.agents/runs/<id>/{status.json,log.txt}` (including the run's `cwd`), closes stdin, and classifies the end: `done`, `failed` (also when a CLI exits 0 but did nothing, e.g. agy "no output produced / auto-denied") or `limit` (usage-limit text, with the retry time).
- Claude Code subagents (Agent tool) are registered by hand: `id=$(node scripts/agents/agent-run.mjs start --name <n> --model "Claude Opus" --title "...")`, optional `ping $id --note "..."`, then `finish $id --state done|failed|limit --note "..."` when the result returns.
- `scripts/agents/open-panel.sh` starts the server (`dashboard-server.mjs`, 127.0.0.1:4747) and opens the window only if it is not already open. The SessionStart hook in `.claude/settings.json` runs it; the orchestrator runs it again before delegating the first task of a session.
- **"Actualizar uso" button:** `POST /api/usage/refresh` (header `X-Agents-Action: refresh-usage`) re-reads Codex and Antigravity at once and Claude's file; the bars also refresh by themselves every 30 s. Claude's numbers come from `scripts/agents/statusline.mjs`, wired as `statusLine` in the git-ignored `.claude/settings.local.json`: Claude Code feeds it a JSON blob after each message and it records `rate_limits` when present (free, no tokens). **Unverified until a real blob arrives**: check `~/.awg-agents/statusline-last.json` for a `rate_limits` key; if missing, fall back to the manual command below.
- **Usage bars (5 h and weekly):** ChatGPT/Codex is read live from the newest `~/.codex/sessions/**/*.jsonl` (`rate_limits`; only as fresh as Codex's last session). Claude's usage can only be read by the orchestrator (MCP `get_usage`), so refresh it with `node scripts/agents/agent-run.mjs usage claude --five <pct> --five-reset <ISO> --week <pct> --week-reset <ISO>` at the start of a session and before big delegations; the panel says "dato de hace N min" when older than 30 min. Google/Antigravity is read live from its local language server (`GetUserStatus` on 127.0.0.1, port and local token from `~/.gemini/antigravity/daemon/hub_*.json`; quota per model group with remaining fraction and reset time), so it needs Antigravity open. Bars turn amber at 70 % and red at 90 %.
- **Clear finished:** the "Limpiar terminados" button (with an inline confirm) calls `POST /api/clear-finished`, which deletes the run folders of every finished run (done, failed, limit) and never touches working ones. The call needs the `X-Agents-Action: clear-finished` header and the localhost Host check, so no other web page can trigger it.
- `stalled` = no output and no git file change in the run's `cwd` for 5 min (a guess, not an error). For running runs with a `cwd` inside a git repo, `dashboard-server.mjs` inspects `git status --porcelain -uall` (cached 15 s per run, capped at 400 files, symlinks skipped, ignoring `node_modules`, `target`, `test-results`, `playwright-report`, `.agents`) and exposes `cwd` and `lastFileChange: { path, at }`. The panel shows `"Último cambio: <file> · <rel>"` (or `"Último cambio en el repo: …"` when multiple running runs share `cwd`). Logs live in `.agents/` (gitignored).
- Never `pkill -f` a script name while agents run: the name also appears in the agents' own command lines (this killed a Codex run on 2026-11-20).

| 2026-11-20 | Dashboard page (single HTML file) | Gemini 4 Hydrogen via `agy`, accept-edits | F | Exit code 0 but **no file written**: every tool call auto-denied in headless mode, same block as 3.8 Flash. The wrapper first reported it as done (fixed: exit 0 + "no output produced/auto-denied" now = failed). |
| 2026-11-20 | Same page, `--mode plan`, "reply with the whole file in one code block" | Gemini 4 Hydrogen via `agy` | A- | 1174 lines, correct API use, clean UI at 360 px (states, filters, counts, tab title), verified in the browser. Workaround for no headless edits: ask for the file as text and save it yourself. |
| 2026-11-20 | Panel server (zero-dep Node, endpoints, Host check) | Codex gpt-6.1-sol medium | B+ | Complete and correct on the first try (endpoints, 403 on bad Host, 400 on bad id verified by Claude); could not bind a port in its sandbox so it did not curl-test. Run died by SIGTERM from Claude's own `pkill`. |
| 2026-11-20 | Read-only audit of the panel wrapper + server (code pasted, `--mode plan`) | Gemini 4 Neon via `agy` | A | 8 findings, all real and concrete (id collisions, status.json race, `--key=value` silently marking failed runs done, false failed/limit classification, symlink/FIFO read in the server, EMFILE, truncated logs); its own report triggered finding #5 live. All fixed by Claude and re-tested. Neon is a strong auditor: use it for Claude/Codex code. |

| 2026-11-20 | Gemini 4 Argon (agy) | Agenda: Gaby away, gear grid, deliveries column | Code and screenshots done; hit the **weekly individual quota** (429, reset in ~162 h) while running its last Playwright pass. Argon's weekly pool went 7 % → 100 % in one day of design + 3 tasks: use Argon sparingly (designs/reviews), not for long Playwright loops. Grade B+ (good UI fixes; missed resolved-market label in the gear and inconsistent counts). |
| 2026-11-20 | Gemini 4 Hydrogen (agy) | New sale corner cases (10 rules) | 9 fixed + 1 OK; pure rules in lib/newSaleRules.ts, 5 Node + 24 E2E new; backend 207, Node 96 green. Grade A. |
| 2026-12-09 | Read-only review of «Free slots» (diff pasted, default mode, "never edit"), two passes | Gemini 4 Neon high via `agy` | A | Pass 1 (whole feature): 11 findings, 10 real and fixed by Claude (partial-failure retry replayed moves, per-day busy flag, today's past hours, in-progress session counted twice, stale card and dialog, squeezed Agenda gear, one read failure blanking the other count, wrong heading, conditional live region). Pass 2 (fixes only): confirmed 8 of 9, found 6 new real defects caused by the fixes (stale server answer in the card, sticky choice, card reopening, confirm not re-checking durations and target room, stale days after a failed refresh, grid gap from an empty live region); all fixed with tests. Lesson: always run a second pass on the fixes. |
