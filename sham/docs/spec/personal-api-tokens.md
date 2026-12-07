# Personal API tokens (spec)

Status: built in this PR (migration 0890, mirror `db/sql/890_api_tokens.sql`, contract 0.15.731). Off by default.

## What it is
A signed-in person makes a token for a script or a report tool. The token reads, as that person, a small chosen part of the data. It is shown once, stored only as a hash, scoped, with an end date, and the person or a System Admin can revoke it at any time.

## Rules
- **Never wider than the owner.** A request with a token runs as its owner in the database, so row security and the owner's rights still decide what is returned. The token can only narrow.
- **Read only in this version.** GET and HEAD on a scope list. No write, no export, no download, no step-up action, no settings, security, users or audit route. Writes need an interactive person (reason, step-up), so they are left out.
- **Scopes.** A token carries one or more scopes (for example `sites:read`, `registers:read`). A scope maps to route prefixes in one shared catalogue (the same deny-by-default list style as `auth/guest-routes.ts`). A route not in the catalogue answers 403.
- **Hashed at rest.** Only a SHA-256 hash and a short prefix (to find it in a list) are stored. The secret is shown once at creation. Lost = make a new one.
- **Expiry.** An end date is required, at most the longest period set by a System Admin (setting `security.api_tokens`: `enabled` off by default, `max_days`, `max_per_user`).
- **Revoke.** The owner or a System Admin ends a token at once. A suspended or disabled owner, or an owner whose rights end, stops the token.
- **Rate limit and audit.** Creating, revoking and every change of the setting write audit rows. Use is not audited row by row: the token keeps `last_used_at`, and every refusal (unknown token, wrong scope, a write, over the limit) goes to the security log. Use is limited to 120 calls a minute per token (429).
- **A token cannot be made from a token** (`/me/api-tokens` is outside every scope). Guest accounts (#635) are views for people outside the staff; once #635 is merged they are meant not to hold tokens, and that rule is added there, not here.

## Build plan
1. Table `api_tokens` (KEEP in `data_reset_plan()`), setting, SECURITY DEFINER doors with audit, `GRANT SELECT, UPDATE` to `pmis_reset_owner`, row in `docs/ops/data-reset.md`.
2. `Authorization: Bearer` path in the session guard, separate from the cookie path (no CSRF, no cookie); it never creates a session.
3. API: `GET/POST /me/api-tokens`, `POST /me/api-tokens/{id}/revoke`, admin list and revoke; setting endpoints.
4. Web: one page, Settings > Security > API tokens: the setting (System Admin only) and the person's own tokens (a System Admin can list everyone's), EN and AR.
5. Tests on PostgreSQL in CI: hash only, scope refusal, expiry, revoke, owner stopped, rate limit, no widening of any permission.

## Covered / excluded
Covered: GET on catalogued read routes. Excluded: all writes, exports, downloads, messages, settings, security, users, audit. No public link.

## Scopes in this version
`sites:read`, `registers:read`, `dashboard:read`, `reports:read`, `warehouse:read`, `as_built:read`. The route prefixes of each are in `apps/api/src/auth/token-routes.ts`; a route outside the list, any export or download path, and any write answer 403 `action_forbidden`.

## Known gaps
- Read only: a script that must write cannot use a token.
- No per-token IP limit.
- A token sees what its owner sees at the time of the call; rights changes apply at once.
