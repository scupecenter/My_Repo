# Screen gate (DS-8)

Test-only. `apps/web/e2e/visual-gate.spec.ts` walks the main screens on the demo data: Home, Dashboard, Sites list, Site Master, two Site tabs, a register, Settings and the command bar.

Rules, on every screen:
- axe-core finds no serious or critical violation (same rules and known-list as `a11y.spec.ts`).
- At 390 px the page does not scroll sideways (document width at most 1 px over the screen).

Cost control: the default run is a subset (en-light 1440 px and ar-dark 390 px). `VISUAL_FULL=1` runs all four looks at both widths. `VISUAL_LOOKS` and `VISUAL_WIDTHS` choose a custom set. `SHOTS_DIR` saves the images. `VISUAL_COMPARE=1` compares against reference images written with `--update-snapshots` on the machine that will compare them.

No app code, API, migration or permission change.

Also checked on every screen: no visible element reaches past the screen edge unless a scrolling or clipping parent holds it (catches a clipped command bar).

Known findings: the first runs found real defects on existing screens (list and grid roles on Home and Site Master, one low-contrast link, and a 390 px page wider than the screen on Dashboard, Home and the Site Master section tabs). They are listed in `KNOWN_FINDINGS` in the spec, printed as "known" in the log, and do not fail the run. Fixing one means deleting its entry, after which the gate holds that screen to the rule.
