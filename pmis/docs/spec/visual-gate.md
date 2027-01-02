# Screen gate (DS-8)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

Test-only. `apps/web/e2e/visual-gate.spec.ts` walks the main screens on the demo data: Home, Dashboard, Sites list, Site Master, two Site tabs, a register, Settings and the command bar.

Rules, on every screen:
- axe-core finds no serious or critical violation (same rules and known-list as `a11y.spec.ts`).
- At 390 px the page does not scroll sideways (document width at most 1 px over the screen).

Default run: all 8 combinations (four looks, en/ar and light/dark, at 1440 px and 390 px), in the web e2e job of CI. `VISUAL_SUBSET=1` runs only en-light 1440 px and ar-dark 390 px, for a quick local check; CI does not set it. `VISUAL_LOOKS` and `VISUAL_WIDTHS` choose a custom set. `SHOTS_DIR` saves the images. `VISUAL_COMPARE=1` compares against reference images written with `--update-snapshots` on the machine that will compare them.

No app code, API, migration or permission change.

Also checked on every screen: no visible element reaches past the screen edge unless a scrolling or clipping parent holds it (catches a clipped command bar).

Known findings: the first runs found real defects on existing screens (list and grid roles on Home and Site Master, one low-contrast link, and a 390 px page wider than the screen on Dashboard, Home and the Site Master section tabs). They are listed in `KNOWN_FINDINGS` in the spec, printed as "known" in the log, and do not fail the run. Fixing one means deleting its entry, after which the gate holds that screen to the rule.

## Rollout (3 phases)

CI is never paused, skipped or weakened in any phase. The gate stays inside the existing web e2e job.

1. Phase 1, all 8 combinations by default (this change). The spec runs the four looks at both widths on every push. Known findings stay listed and do not fail the run; anything new fails it.
2. Phase 2, burn down the known findings. Each fix removes its `KNOWN_FINDINGS` entry in the same PR, so the gate then holds that screen to the rule in all 8 combinations.
3. Phase 3, reference images. `VISUAL_COMPARE=1` is turned on in CI only after the references are written with `--update-snapshots` on the CI browser and fonts (see above) and the phase 2 list is empty.
