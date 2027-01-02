# P10: Daily Plan toolbar, one More menu

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.
Export and Copy for email left the toolbar and the loose "Settings" link left the title row. They are entries of the standard More menu (`more-menu`): Export, Copy for email, and Screen settings (the standard gear, shown only to people who may open Settings, same gate as before). Add site stays a primary button; Layout and Columns stay. Test ids `daily-plan-export` and `daily-plan-copy` are kept on the menu items.

## Done (verified 2026-12-09)

dailyPlan.test.tsx P10 assertions (More menu holds Export, Copy for email, Settings; no loose toolbar buttons); e2e dailyPlan.spec.ts uses more-menu; daily-plan-export and daily-plan-copy testids on the menu items
