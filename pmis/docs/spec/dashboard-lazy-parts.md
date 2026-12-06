# DB-P6: skeleton and lazy load of cards; the dashboard in parts (no migration)

Row DB-P6 of the work order (re-ported from #1216 onto main; includes the audit remainder: the payload is not one request per tab).

## What it does
- Web: cards after the first two mount when they come near the viewport; a skeleton holds the place (`LazyBlock`). A card hidden by the layout never renders. Reader option in the View menu, saved in this browser. Print and TV mode mount everything.
- API: `GET /dashboard` takes an optional `parts` (comma list of `headline`, `pipeline`, `streams`, `sla`, `gates`, `issues`, `health`, `delay`, `regions`). The answer holds `meta`, `basis`, `filters` and only the listed sections. An unknown name is 422 `invalid` at `/parts`. Without `parts` the answer is whole, as before.

## Rules
- Same rights, filters and shared 30 s cache for every `parts` value, so several part requests cost one calculation.
- Additive: no migration, no grant, no new route.

## Rollout
- Applies to: the Dashboard cards (per browser) and the `parts` parameter (any caller of `GET /dashboard`).
- Does not apply to: other screens, print and export, callers that do not send `parts`.
- Default: the lazy option as in the View menu; `parts` absent = whole answer. Grants: none.
