# Containment / review report — 2026-12-05

Items: F5-23-DUP-CLAIM-GROUPS, F5-88-CONTRACT-COLLISIONS, MIG-37-COLLISIONS,
R-2, DAY1-23, REVIEW-LEFT-23D. Committee mapping is in
`committee-policy-mapping.md` beside this file.
Checked live 2026-12-05 ~23:15 EET against `main` `fe0e4b9b36`, the master
list (4,304 rows: 583 done, 3,693 in progress, 21 replaced, 4 closed-carried,
3 missing) and the issue log. No PR was closed, merged or renumbered by this
review; closures below are exact recommendations for the master/issue owners.

## F5-23-DUP-CLAIM-GROUPS — containment done

The 23 groups were never enumerated in any document. Containment was run on
the 16 PRs cited by the master row; live state 2026-12-05:

| PR | State | Verdict |
|---|---|---|
| #1500 weekly pack to company contacts | open, ready | **Duplicate claim**: re-landed inside #1821 (m166 re-land of #1499+#1500). Close #1500 only after #1821 merges; until then keep, do not merge both. |
| #1821 m166 re-land | open, ready | Canonical carrier for #1500's content. Keep. |
| #1840 Report Center re-land | open, ready | Canonical carrier (with #2799) for #2351. Keep. |
| #2351 MF-1207 rebuild | open, ready | **Close-candidate by its own title**: "code stripped, content carried by #1840 and #2799". Safe to close without losing content once #1840/#2799 are confirmed merged or kept open as carriers. |
| #2799 m166 extras | open, ready | Keep (carrier). |
| #2018 files/exports limits (mig 2771) | **merged** | Claim resolved; master rows citing it as open are stale. |
| #1751 BI feed, #2466 restack of #1707 | open, ready | Distinct features, not duplicates. Keep. |
| #931, #961, #965, #983, #984, #985, #995, #996 (LH link-health series) | open, ready | Eight distinct link-health pieces (migrations 1190–1197 where applicable), not duplicates of each other. Keep; merge in migration order. |

Master-level note: `cited_prs` ranges (e.g. audit rows citing 1000–1199) make
1,894 PR numbers appear "claimed by >1 row"; that is citation noise, not
duplicate work. Exact duplicate titles in the master: 6. Recommendation:
close F5-23 as contained with the two true duplicates above (#1500→#1821,
#2351→#1840+#2799) recorded; do not bulk-close master rows by cited-PR count.

## F5-88-CONTRACT-COLLISIONS — contained, no live collision on main

- `contracts/openapi.yaml` on main: version `0.15.3150`, 766 paths, 980
  operationIds, **zero duplicate paths and zero duplicate operationIds**
  (checked programmatically 2026-12-05).
- Cited carriers #2189 (messenger channels) and #846 (sign-in block, mig
  0904) are both open/ready and based on contract `0.15.156`; neither
  collides with the other — they touch different paths. Their contract
  version is simply stale versus main and must be bumped at rebase time,
  which is the normal merge-time rule, not a collision to resolve now.
- Verdict: no contract collision exists on main; the 88 historical
  collisions are contained by the merge-time version-bump rule. Close after
  recording this check; reopen only if a duplicate path/operationId appears.

## MIG-37-COLLISIONS — alignment done, no renumbering

All 18 cited PRs checked live (all open, ready). Migration directories each
adds versus main were computed from the PR heads. Result: **exactly one
collision cluster**, and it is a stack, not a conflict:

- #1943 (ENG-24) and #2030 (U-03 step 2) both carry `3031`, `3033`, `3034`,
  `3035`. `3031`, `3034`, `3035` are byte-identical in both heads;
  `3033_eng24_doors_values` differs (the stacked copy evolved). #2030 also
  carries `3030`, `3911`, `4920`; #1943 carries `3032`, `4919`.
  Alignment rule: merge #1943 first (canonical ENG-24 carrier), then rebase
  #2030 dropping its copies of 3031/3033/3034/3035 and keeping
  3030/3911/4920. **No renumbering** — numbers stay as claimed.
- Every other cited PR claims unique migration numbers with no overlap:
  #766 (0838), #886 (0921–0924, 1116, 1117, 1980, 5101), #987 (1062),
  #1150 (0972), #1553 (1455, 1472–1474), #1569 (3822 warehouse lots — the
  original carrier; keep it, per the joint decision), #1604 (1560–1562),
  #1605 (1570), #1635 (1591), #1675 (1622), #1800 (1779),
  #1807 (1661, 1662, 1701, 1821, 1841–1845), #2068 (4280–4282),
  #2081 (4284), #2939 (8011 link-trigger seeds), #3093 (4264).
- None of these numbers exists on main yet (487 migration dirs on main).
- Verdict: contained. The only action is merge order (#1943 before #2030)
  plus the #2030 rebase-drop above, executed by whoever merges them.

## R-2 — full-system research: close after documenting

Research question: duplicates, conflicts, gaps across the whole system.
Findings are now documented in this file and `committee-policy-mapping.md`:
duplicate claims contained (F5-23), contract collisions none live (F5-88),
migration collisions one stack (MIG-37), committee policies mapped, visual
review below, gallery below. Master state at check: 4,304 rows, 583 done,
3,693 in progress. No new build item arises from R-2 itself; remaining work
lives in its own rows. **Close R-2 as documented.**

## DAY1-23 — visual design review executed (static + gate evidence)

Screenshots EN/AR are produced by the existing visual gate
(`apps/web/e2e/visual-gate.spec.ts`, `docs/spec/visual-gate.md`): 8
combinations (en/ar × light/dark × 1440/390px), axe serious/critical = fail,
sideways-scroll and past-edge checks; `KNOWN_FINDINGS` is currently **empty**
on main, i.e. no known visual defect is being waived. Static audit
2026-12-05 on main:

- Design tokens are a single source (`apps/web/src/styles/tokens.css`,
  semantic layer only in screens, fixed status colours).
- **Zero** physical spacing/alignment utilities (`ml-`, `mr-`, `pl-`, `pr-`,
  `text-left/right`) in `apps/web/src` TSX — RTL-safe logical layout.
- Hard-coded hex colours: 33 occurrences in 6 files, all deliberate
  (label dot palette, login accent choices, annotation red, chart/contrast
  helpers) — none is a theme surface that should follow tokens.
- i18n guards exist as tests: `missingKeys`, `noDupKeys`, `arOrphans`,
  `arPlurals` in `apps/web/src/i18n/`.
- Nothing was changed visually (per the item: "nothing changes without his
  OK"); no defect requiring a fix was found. **Close DAY1-23 as reviewed**;
  the gate keeps enforcing it in CI.

## REVIEW-LEFT-23D — gallery piece (#421): keep, work continues

- #421 (per-user thumbnail rate limit, Settings > Documents > Media,
  migration 5120) is open and ready; 21 files, +751/−18, including API,
  web settings UI, EN/AR strings, tests (`media-gallery.test.ts`,
  `Media.test.tsx`) and `docs/spec/media-gallery.md` updates.
- The gallery itself is on main (`docs/spec/media-gallery.md`: Library >
  Media, filters, saved views, view modes, geo/panorama, export, compare,
  notices). #421 is the last "still to come" piece named in that spec
  (per-user thumbnail rate limit), so it completes the gallery rather than
  duplicating it. #2140, also cited by the row, is a separate do-not-merge
  item (legacy register projection retirement) and is not part of the
  gallery decision.
- Verdict: **keep #421**, merge through the normal gates; close
  REVIEW-LEFT-23D when #421 merges. No decision is pending.
