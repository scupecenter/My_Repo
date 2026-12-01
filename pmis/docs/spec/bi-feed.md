# BI feed (read-only reporting feed for Power BI, Tableau and similar tools)

Status: draft, built in steps (see "Steps"). The feed is SWITCHED OFF by default. Turning it on later is one switch in Settings plus connecting the tool.

## What it is
A read-only, paged JSON feed of the datasets the Report Center already knows. The BI tool calls it with a personal API token (spec: `personal-api-tokens.md`). It runs as the token owner, so every limit that applies to that account (rights, region RLS) applies to the feed. No new reporting engine, no view, no table grant.

## Rules
- Setting `integrations.bi_feed` = `{enabled:false, row_cap:1000, owner_ids:[]}`. Changed only through `admin_set_bi_feed` (System Admin, reason, If-Match version, audit row `bi_feed_update`).
- Scope `reports:bi_read` (new, in `api_token_scopes()`). Held alone, never mixed with another scope. A token is made only while the feed is on and only by an account named in `owner_ids`.
- Owners are ordinary active accounts a System Admin names for this, never a System Admin and never a break-glass account. Give each one a single narrow region with the usual user admin; the database then returns only that region.
- Every call passes `bi_feed_gate()`: feed off, or owner removed, stops the feed at once. It returns the row cap.
- Paged JSON: `page` and `page_size` (at most `row_cap`), a hard cap per call. No export, download or file path. GET only (the token rules of 0890 stay).
- Rate limit: the 0890 limit of 120 calls a minute per token (429). Refusals go to the security log as before.
- Every read writes one audit row `bi_feed_read` (dataset, rows, page) through `bi_feed_audit_read()`.

## Reused
Personal API tokens (#660, merged), the token guard and rate limiter, region RLS, the Report Center run (#1684 to #1698, still open, so the endpoint steps stack on #1698), the settings pattern and `log_audit_write`.

## New (each one is a decision of the owner of the system, drafted here, not assumed)
- New token scope `reports:bi_read`.
- Per-use audit rows (new audit action `bi_feed_read`, no new table).
- A rule on who may hold the BI scope (`owner_ids`), the "dedicated narrow-region owner" account kind. It is a named list of existing accounts, not a new role or permission key.
- No view, no GRANT SELECT, no new table.

## Steps
1. Migration 1701: setting, doors, scope, gate, audit function (this PR).
2. API: `GET /bi/datasets` and `GET /bi/datasets/:key` (token route allowlist, row cap, per-use audit).
3. API: setting endpoints `GET/PUT /settings/bi-feed`.
4. Web: Settings > Data > BI feed (switch, owner accounts, row cap, how to connect), EN and AR.
5. Tests on PostgreSQL in CI: off by default, scope refusal, owner rules, row cap, region RLS, audit rows, rate limit, nothing else widened.
6. Customer doc: connecting Power BI and Tableau to a plain JSON URL with a bearer token.

## Known gaps
- Plain paged JSON now. OData can follow if a tool needs it.
- Power BI and Tableau were not connected in this build; the format is the plain JSON both read natively over a web connector.
