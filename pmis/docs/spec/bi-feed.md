# BI feed (read-only reporting feed for Power BI, Tableau and similar tools)

Status: draft, built in steps (see "Steps"). The feed is SWITCHED OFF by default. Turning it on later is one switch in Settings plus connecting the tool.

## What it is
A read-only, paged JSON feed of the datasets the Report Center already knows. The BI tool calls it with a personal API token (spec: `personal-api-tokens.md`). It runs as the token owner, so every limit that applies to that account (rights, region RLS) applies to the feed. No new reporting engine, no view, no table grant.

## Rules
- Setting `integrations.bi_feed` = `{enabled:false, row_cap:1000, daily_calls:0, owner_ids:[]}`. Changed only through `admin_set_bi_feed` (System Admin, reason, If-Match version, audit row `bi_feed_update`).
- Scope `reports:bi_read` (new, in `api_token_scopes()`). Held alone, never mixed with another scope. A token is made only while the feed is on and only by an account named in `owner_ids`.
- Owners are ordinary active accounts a System Admin names for this, never a System Admin and never a break-glass account. Give each one a single narrow region with the usual user admin; the database then returns only that region.
- Every call passes `bi_feed_gate()`: feed off, or owner removed, stops the feed at once. It returns the row cap.
- Paged JSON: `page` and `page_size` (at most `row_cap`), a hard cap per call. No export, download or file path. GET only (the token rules of 0890 stay).
- Rate limit: the 0890 limit of 120 calls a minute per token (429). Refusals go to the security log as before.
- Daily call budget (migration 1821): the setting gains `daily_calls` (0 to 100000; 0 = no budget, the default). With a budget set, `bi_feed_gate()` counts the caller's `bi_feed_read` audit rows of the current UTC day and refuses with `rate_limited` once it is spent; the day opens again at midnight UTC. The count rides the audit rows the feed already writes, so no new table. `GET /bi/datasets` answers `daily_budget` and `daily_used` so a client sees where the day stands. Changed through the same door `admin_set_bi_feed` (System Admin, reason, If-Match version, audit row `bi_feed_update`).
- Dataset-changed event (migration 1841): the kind `bi_dataset_changed` on the existing outbound engine (0612, 0860) - same destinations, queue, HMAC signing, retry and mail path, off while either the outbound switch or the feed is off. `bi_dataset_changed_emit(key)` queues one delivery per listening destination; the payload is `{event, dataset, at, link}` only, and a receiver then reads the feed with its own token (with `since` for just what changed). The Report Center source calls the emit when its data changes (step 3); the emit never raises into the caller.
- Every read writes one audit row `bi_feed_read` (dataset, rows, page and `token_id`, the personal API token that made the read) through `bi_feed_audit_read()`. The token id is a reference only, never the secret. It is NULL when the call has no token. It goes in the existing audit after-json: no new table or column.

## Reused
Personal API tokens (#660, merged), the token guard and rate limiter, region RLS, the Report Center run (#1684 to #1698, still open, so the endpoint steps stack on #1698), the settings pattern and `log_audit_write`.

## New (each one is a decision of the owner of the system, drafted here, not assumed)
- New token scope `reports:bi_read`.
- Per-use audit rows (new audit action `bi_feed_read`, no new table).
- A rule on who may hold the BI scope (`owner_ids`), the "dedicated narrow-region owner" account kind. It is a named list of existing accounts, not a new role or permission key.
- No view, no GRANT SELECT, no new table.

## Isolation
The feed is one removable stack: the folder `apps/api/src/bi`, migration 1701 (setting, scope, gate, audit) and the web card. It reads datasets through one interface (`BiDatasetSource`); the Report Center is one source, connected in its own small step. Nothing outside imports the folder except two spreads in `app.module.ts` and the scope line in `auth/token-routes.ts`. Without a source the feed lists no dataset.

## Steps (separate draft PRs)
1. Migration 1701: setting, doors, scope, gate, audit function (this PR, base main).
2. API core: `/bi` controller, gate, paging and row cap, per-read audit, the `BiDatasetSource` interface, token route (base main).
3. Report Center source: one file that implements the interface over the Report Center run (stacked on the Report Center PRs).
4. OData v4 read-only endpoint (`$metadata`, service document, `$top`, `$skip`, `$filter`, `$select`, `$orderby`, `$count`, `@odata.nextLink`) over the same source and gate.
5. Setting endpoints `GET/PUT /settings/bi-feed`, and the Settings > Data > BI feed page (switch, owner accounts, row cap, datasets, a connect guide for each tool in EN and AR).
6. Tests on PostgreSQL in CI and an OData conformance test.
7. Customer doc: connecting Power BI, Tableau, Metabase, Superset, Grafana, Looker Studio and Excel Power Query.

## Known gaps
- Plain paged JSON now. OData can follow if a tool needs it.
- Power BI and Tableau were not connected in this build; the format is the plain JSON both read natively over a web connector.
