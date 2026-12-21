# P6: Inbox "Show" select

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.
The Inbox toolbar had All/Unread buttons, a "Hide/Only/Include snoozed" select and an "All kinds" select that duplicated the tabs. Now one `Show` select (`inbox-show`) holds the six combinations of unread/all and snoozed hidden/only/included. The kind select is gone; `?kind=` and saved views still work and show a removable chip (`inbox-kind-chip`). URL parameters (`unread`, `snoozed`, `kind`) and saved-view payloads are unchanged, so old links and views keep working.

## Done (verified 2026-12-09)

inbox-show select and inbox-kind-chip in web code; the old "All kinds" select is absent from Inbox.tsx
