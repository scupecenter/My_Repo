# Deep settings search (C2-2)

The search box at the top of Settings searches every setting by what it is and
what it does, not only by the tab and section titles.

## What it searches

- The setting's **key**, **group** and **section** (the stable identity from the
  settings registry).
- The **title and description**, in Arabic and English.
- The **synonyms**: the words people actually type (for example `idle`, `stale`,
  `تنبيه`, `holidays`).
- Every word of the query must match (AND); case and tatweel are folded, so
  `الإعـدادات` matches `الإعدادات`.

Section and tab hits still come first; a single setting's hit follows them and
opens through its deep link (C2-1):
`/admin/settings/<group>/<section>#setting:<key>`.

## Changed only (`@modified`)

`@modified` in the query (VS Code style), or the **Changed only** button beside
the box, keeps only the settings changed from their shipped value. Changed is
read from the audit log: a setting with an audit row (`entity_type = 'setting'`,
`entity_id = <key>`) is changed. The audit log is kept for a limited time, so
an old change can fall out of the filter; that is documented, not hidden.

While the server answers a changed-only query the box shows "Searching…"; it
never shows local results it cannot prove changed. When the server is
unreachable the box falls back to the local registry index for ordinary
searches, so it never waits on the network to show what it already knows.

## Counters

The results show the match counts per group (`Workflow (3)`, `Screens (1)`),
computed over all matches before the list is cut to 12. The same helper,
`countHitsByGroup`, feeds the sidebar counters (C2-9).

## What a caller never sees

A hidden setting never appears, and its name is never shown:

- admin-only sections only for System Admins;
- the security group only for callers who may view the security settings pages
  (the same rule as the settings UI, N-050).

## Server

`GET /settings/search?q=&changed_only=&limit=&offset=` (migration 10341,
`db/sql/10341_settings_search.sql`, contract 0.15.10341), on the settings
screens controller. `settings_search` is a SECURITY DEFINER function owned by
`pmis_definer`, PUBLIC revoked, `pmis_app` executes the search only. It
answers `{total, counts, items}`: the total over all matches, the counts per
group, and one page of hits (limit 1 to 50, default 20, offset 0 or more).
The catalogue, `settings_search_catalogue()`, is the same 19 settings as the
web registry (`settingsRegistry.ts`); the API test asserts the two carry the
same keys and the same English titles.

The registry covers the settings the search knows today: notifications policy
and module, the idle-task alert, the dashboard settings and goals, the
interface features, the DLP months, meeting carry-over, holiday import, the
system values (invitations, drafts, snapshot catch-up, mail retry) and the
five PMO settings (type, EVM thresholds, gates, benefits, risks). The PMO
links resolve fully when the PMO group lands (S2-4); the keys and the search
are ready now.

## Tests

- `settingsSearch.test.tsx`: `@modified` parsing, registry search in both
  languages, hidden settings never shown, counts per group, a registry hit
  with its deep link, the Changed-only button.
- `settings-search.test.ts` (own database, `TEST_DATABASE_URL_SRCH`):
  catalogue equality with the web registry, content and synonym search,
  Arabic search, counts and pagination, empty query, changed-only after a
  real change through `PUT /settings/idle-task-alert`, role filtering, 401
  without a session.
