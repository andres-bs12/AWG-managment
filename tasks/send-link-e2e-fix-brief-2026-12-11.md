# Send link: fix the full E2E suite after the polish pass (brief, 2026-12-11 03:30)

The full Playwright suite (all projects) after your polish pass: 1328 passed, 132 failed. The failures are 22 distinct
tests repeated over the projects (desktop, mobile, tablet, ipadPortrait, ipadLandscape). You ran only the targeted
specs; these older specs still drive the old step 2 (pickup first). Work only in this folder; never push, merge or
deploy. Code in English.

Failing tests:
- `e2e/new-sale-corner-cases.spec.ts`: lines 194 (Rule 1), 241 (Rules 2 & 9), 266 (Rule 3), 294 (Rule 7), 320
  (Rule 10), 382 (Rule 8), 394, 406, 418, 458, 608, 670.
- `e2e/staff-review.spec.ts`: lines 142, 193, 273, 884, 1005, 1234.
- `e2e/two-markets.spec.ts`: lines 206, 253.
- `e2e/market-stock-sales.spec.ts`: line 24 (three viewports).
- `e2e/a11y-visual.spec.ts`: line 8, only the `/buy` design screenshot differs. Claude checked it: the baseline
  predates the size selector; tonight's only change there is the neutral copy. Update that snapshot
  (`--update-snapshots` on this spec only) after confirming the axe checks pass.

These tests protect real business rules: the ten corner cases in `frontend/src/lib/newSaleRules.ts`, midnight in
Vienna, two markets at once (paint only where Gaby is), capacity, Post cutoff and the finished-with-custom rule,
legacy Vienna drafts, Make room, the "order already created" safeguard, server prices and the recorded deposit.

For every failing test, decide and record one of:
- A. UI changed, rule unchanged: rewrite the steps for the new step 2 (painting first, then pickup derived from the
  slot) or the new step 3 (payment first), keeping every assertion about the rule.
- B. The rule itself was replaced by tonight's design (for example "pickup first checks capacity up to the pickup
  hour" becomes "the pickup offered never starts before the painting slot ends"): rewrite the test for the new rule
  and say exactly which old assertion became which new one.
- C. A real regression: fix the code (not the test), add the case to the test if missing.
Never delete a test, never drop an assertion without replacing it, never loosen a time or amount check.

Run each changed spec on every project: `PW_PORT=5198 PW_WORKERS=3 npx playwright test <spec> --trace=off`. Then
run the whole suite once (`PW_WORKERS=3 npx playwright test --trace=off --reporter=line`) and make sure it is green
apart from known flakes (report any flake with how often it fails). Delete `test-results` and `playwright-report`
afterwards (the disk is almost full). Also run `npm run lint`, `node --test tests/*.test.mjs` and
`VITE_DATA_SOURCE=http npm run build`.

Commit in small commits. Report in under 40 lines: a table of the 22 tests with A/B/C and one line each, any code
fixed under C, and the final suite numbers.
