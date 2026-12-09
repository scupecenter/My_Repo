# Plan: admin default for the comfort switches

Scope, 2026-11-29: The admin sets the default in Settings; each device or user can still change it for themselves ("On this device").

Covered: all eight switches that share the per-device mechanism (skip link, row keys and peek card, table options, view folders, copy link, chart PNG, totals row, remember scroll). One setting, one migration (0876), one card in Settings > Screens > Interface.
Excluded: forcing a switch on or off for a person (their own choice always wins); per-role or per-region defaults; any change to what a feature does.
Connections checked: `lib/uiExtras.ts` is the only reader of the stored choice, so the eight features follow it with no change. The settings audit trail and the guarded-keys trigger are reused from 0829.
