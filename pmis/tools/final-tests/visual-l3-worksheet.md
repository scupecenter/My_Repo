# HOLD-VISUAL-L3 - Visual inspection Level 3 worksheet

Final-tests umbrella item. This worksheet is the review record for the visual inspection Level 3: it proves every
in-scope screen and flow is visually correct and usable in Arabic and English, RTL and LTR, light and dark, and on
the agreed viewports and devices, on the final merged candidate. Companion automation: `visual-l3.mjs` (same
directory) generates the inspection matrix from the app's routes and validates the filled matrix and defect register
before sign-off.

The inspection runs at the **end phase only**: once, on the merged release candidate, with a recorded SHA and green
checks. It does not run in CI and it never deploys anything.

## Entry criteria

- Build/feature freeze is in effect for the candidate.
- The candidate is merged on `main`; its SHA is recorded below and on every matrix row.
- The candidate's checks are green.
- The screen/flow inventory is generated (see Procedure), roles and permissions needed for every screen are known,
  and the test accounts and synthetic data are prepared.
- The agreed viewports/devices are confirmed (defaults below; adjust only before the review starts, never mid-pass).

## Axes

| Axis | Values |
| --- | --- |
| Screen/flow | Every route from the inventory, every dialog, print/export views, and the SiteConnect surface (added manually - it is not routed from `apps/web/src/App.tsx`). |
| State | `default`, `empty`, `loading`, `error`, `permission-denied`. A screen that cannot show a state is marked `N-A` with the rationale. Print/export is reviewed as an extra state row on every screen that has a print or export view. |
| Language | `en`, `ar`. The Arabic pass also verifies direction: the `ar` review is the RTL review (layout mirror, alignment, numerals, truncation). |
| Theme | `light`, `dark`. |
| Viewport | `desktop-1440x900`, `mobile-375x812` (defaults; the agreed set is confirmed at entry). |

Synthetic/test data only. Screenshots and any other evidence carry no secret values and no personal data.

## Procedure

1. Generate the matrix (from the repo root):

   ```bash
   node pmis/tools/final-tests/visual-l3.mjs inventory
   ```

   This reads the routes from `apps/web/src/App.tsx` (guest tree and staff tree) and writes
   `pmis/tools/final-tests/visual-l3-matrix.csv` - one row per screen x state x language x theme x viewport. Add
   rows for dialogs, print/export states, and the SiteConnect surface at this point.

2. Create the defect register `pmis/tools/final-tests/visual-l3-defects.csv` with the header
   `id,severity,screen,description,status,owner,accepted_by,accepted_date`.

3. Inspect every row on the candidate build. For each row fill `result` (`PASS` / `FAIL` / `N-A`), `sha` (the
   candidate SHA), `defect` (the register id when `FAIL`), and `note` (rationale, required for `N-A`). A screenshot
   set backs the pass; keep it with the review record.

4. Work the defect register. Severity:

   | Severity | Meaning | Rule |
   | --- | --- | --- |
   | `critical` | Screen unusable, wrong data shown, or a security-relevant visual failure | Must be fixed and `retested-pass` |
   | `high` | Major breakage in one axis (e.g. unreadable in dark, broken RTL) | Must be fixed and `retested-pass` |
   | `medium` | Visible defect with a usable workaround | Fixed, or `accepted` with `accepted_by` and `accepted_date` |
   | `low` | Cosmetic | Fixed, or `accepted` with `accepted_by` and `accepted_date` |

   Retests go on the same matrix rows (result updated, SHA updated to the retest build).

5. Validate before sign-off:

   ```bash
   node pmis/tools/final-tests/visual-l3.mjs verify
   ```

   Exit 0 means: every row inspected, every row carries the candidate SHA, every `FAIL` links a register id, every
   `N-A` has a rationale, no critical/high defect is open or merely accepted, and every accepted medium/low has an
   owner and a date. `summary` prints the counts only.

6. Record the sign-off below.

## ASVS L3 / WSTG visual spot-checks

The security checklist (`sec-asvs-l3-wstg-checklist.md`, sibling final-tests item) covers the controls; this table
covers what those controls *look like*. Each line is reviewed on the candidate in both languages and themes:

| Check | Source | Pass when |
| --- | --- | --- |
| Error pages (404/403/500) | WSTG-CONF / ASVS V7 | Friendly page, no stack trace, no path or config leakage |
| API error rendering | ASVS V7.4 | UI shows a safe message; no raw response body or internals |
| Login failure message | ASVS V2.2 / WSTG-ATHN | Generic message; no account-existence leak |
| Lockout / rate-limit feedback | ASVS V2.2 | Clear message, no counter or timing detail |
| Session-expired redirect | ASVS V3 | Redirect to login with a calm notice; no data left on screen |
| Password policy feedback | ASVS V2.1 | Rules shown before submit; failures named, never the secret |
| Print/export views | WSTG-BUSL | No hidden data, no debug markers, header/footer correct in both languages |

A failed spot-check is a defect in the register with severity per the table above.

## Evidence

- The dated matrix (`visual-l3-matrix.csv`): screen/state/language/theme/viewport/result/SHA per row.
- The screenshot set, organized by screen and axis.
- The defect register (`visual-l3-defects.csv`) with retest results.
- The `verify` output at sign-off.
- The sign-off record below.

## Sign-off

| Field | Value |
| --- | --- |
| Candidate SHA | |
| Review date | |
| Matrix rows inspected | |
| Defects (critical/high/medium/low) | |
| Open critical/high at sign-off | 0 |
| Accepted medium/low (owner + date each) | |
| `visual-l3.mjs verify` result | |
| Reviewer | |
| Sign-off | |
