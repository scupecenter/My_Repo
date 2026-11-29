# DS-3: every table screen in the phone cards setting (no migration)

#999 gives StandardTable a card list under 640px and #1143 adds the `cards` setting (Settings > Screens > Interface). StandardTable already reads that setting by its `screen` key, but the editor only listed the five screens #1143 built. This change lists every StandardTable screen in the editor (about 60 keys), so each table moved in the table batches can be switched to the full table or given its two key lines.

A test (`cardScreens.test.ts`) scans the sources and fails when a StandardTable `screen` key is missing from the list, so later table batches cannot forget it.

Tables with cards today: every screen in `CARD_SCREENS`; the card title, status and key lines come from each table's `card` roles. Not applicable: register grids on TableKit (they have their own card layout from #1143), dashboards' charts, edit grids with inputs.
