# P10: Daily Plan toolbar, one More menu

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.
Export and Copy for email left the toolbar and the loose "Settings" link left the title row. They are entries of the standard More menu (`more-menu`): Export, Copy for email, and Screen settings (the standard gear, shown only to people who may open Settings, same gate as before). Add site stays a primary button; Layout and Columns stay. Test ids `daily-plan-export` and `daily-plan-copy` are kept on the menu items.

## Done (verified 2026-12-09)

dailyPlan.test.tsx P10 assertions (More menu holds Export, Copy for email, Settings; no loose toolbar buttons); e2e dailyPlan.spec.ts uses more-menu; daily-plan-export and daily-plan-copy testids on the menu items
