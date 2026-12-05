# Spec: one activity feed (FR-6 step 2)

From the FR-6 spec (follows, tags, locks, activity). Stacked on the labels catalogue step (#1481).

- `GET /entities/{kind}/{id}/activity?include=comments` returns one feed of history steps and comments, oldest first. Each item has `kind` (`history` or `comment`) and `at`. Without `include` the answer is the history alone, as before.
- Service-level aggregator in `EntityActionsService`. No table, no SQL function, no migration. Each source (history, comments) is called through the service that owns the kind, so each keeps its own read checks, region and module rules, and DTO. Comments are included only while the kind has the active `comments` feature.
- Paging: both sources order by (created_at, id) and take the same (timestamp, id) cursor, so the feed cursor is the last item shown. Timestamps in the cursor have millisecond precision.
- `include=comments,links`: link items come from `record_links` (the derived mirror), read with its own row-level rule (both ends readable). Links are shown as added when the mirror created them; a rebuild of the mirror can show one again and removed links are not recorded, because the mirror keeps no history. Only active link types are listed.
- Lock changes join the feed when locks exist (step 3): one more entry in the aggregator.
- Follows: only a count can be shown, and a person can read only their own follow rows today, so a count needs a new read rule. It is deferred until a kind needs it, and follows stay on the existing definer functions unchanged.
- Locks: step 3, a separate non-active draft.
- Test: feed order, comments in, plain call unchanged, paging, a stranger gets 404.

## Web tab (U-15)
The Related panel (`EntityRelated`, button dialog and inline section) renders the feed as an "Activity" list for the kinds that have it (the task; register records have their own Activity tab). `include=comments,links,locks` is always asked; the feed hides itself when empty or refused (a kind without the feed answers 404). No new setting: the tab follows the `entity_features` rows. Test: `components/EntityRelated.test.tsx`.
