# UX-3 follow-up: every bare Loading line moves to the shared states

Stacked on the UX-3 PR. Same rule: a pending read shows QueryFallback (loading, or the 403 / 501 / error state with retry), never a line that stays for ever.

## Covered (33 places in 30 files)
QueryFallback: Register columns (2), Register state panel, Custom registers (settings and hub), Stream columns, Item columns, Register rules, Matrix, Daily plan settings, Dashboard share (2), Site dismantle, Site relations map, Column dialog, Entity related, Change diff, Site snags, Workflow locks, Site linked records, Site map, Announcement results, Invite accept, Messages, User detail, Roadmap section, Site applicability, Effective access card, Legacy conversion, Site (task grid), Task drawer.
LoadingSkeleton (no query to read an error from): History dialog, Doc slots suggest dialog, Archive file preview, Media viewer (its failure keeps its own message).

## Stays
Register drawer and Task drawer keep a screen-reader title with the word "Loading" (a dialog needs a title); the Task drawer also shows the shared state. The guard test in `lib/designQuality.test.ts` fails if a new bare Loading line appears.

## Result
Bare Loading lines left: 0 (two titled drawers).
