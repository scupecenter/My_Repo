# Plan: admin default for the comfort switches

Decision of Ahmed, 2026-11-29 (relayed): option 3. The admin sets the default in Settings; each device or user can still change it for themselves ("On this device").

Covered: all five switches that share the per-device mechanism (skip link, row keys and peek card, table options, view folders, copy link). One setting, one migration (0876), one card in Settings > Screens > Interface.
Excluded: forcing a switch on or off for a person (their own choice always wins); per-role or per-region defaults; any change to what a feature does.
Connections checked: `lib/uiExtras.ts` is the only reader of the stored choice, so the five features follow it with no change. The settings audit trail and the guarded-keys trigger are reused from 0829.
