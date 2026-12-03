# Dashboard drill-through, card notes, card PDF (N-088)

Status: built.

- Drill-through: a click on a part of the status ring opens the Site Master with the same filters and that status (`dashboard_status`), the same link the status chips use. Hover hint on the chart.
- Card notes: hover or focus any Dashboard card and a small note button appears at its corner. The note (up to 500 characters) is kept in this browser per user and card; an empty text removes it. It is not sent to the server and no one else sees it.
- Card PDF: the second button prints that card alone (Print dialog, Save as PDF), with its note under it. The card is found by its test id, so a new card gets the tools without code.

No API, migration, permission or contract change. The PDF holds only what the card already shows to this user.

Where: `components/CardTools.tsx`, `lib/cardNotes.ts`, print rules in `styles/index.css`, the click in `pages/Dashboard.tsx`, EN and AR strings under `dash.card_tools`, tests in `components/CardTools.test.tsx` and `pages/dashboard.test.tsx`.

Not in this PR: server-stored shared notes (would need a table and a permission), drill-through from the other charts (the shared EChart `onClick` is ready for them).
