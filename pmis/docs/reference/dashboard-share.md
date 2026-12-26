# Dashboard share links (0561, contract 0.15.402)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

A durable, revocable link to a read-only dashboard view, from the owner's decision of 2026-11-26 00:51.

## What a link is

A link is only an envelope: a label plus the GET /dashboard query (`ref_date`, `region_id`, `cluster_code`, `scenario`, `stream`, `view`, `exclude_overrides`). It grants nothing by itself. Whoever opens it signs in with their own account, and the data they see comes from the normal GET /dashboard of *that* user, so role tabs and region visibility are always the opener's own — a person without `dashboard.view` can open the envelope but the dashboard still refuses them.

## Create

Dashboard toolbar → Share. Pick a label, an expiry (7, 30, 90 or 365 days; default 30) and give a reason (required, audited). The dialog copies the full link `/dashboard/shared/<token>`.

## Manage

Settings → Dashboard → Share links lists your links (a System Admin sees everyone's) with opens, state (active / expired / revoked) and Revoke, which also takes a reason. Revoking or expiry closes the link: opening it afterwards answers `410 gone`, an unknown token is a plain `404`.

## Audit

Every create, open, refusal (expired or revoked) and revoke is in `audit_log` (`dashboard_share_created`, `dashboard_share_opened`, `dashboard_share_refused`, `dashboard_share_revoked`) with the actor and reason.

## API

- `POST /dashboard/share-links` — `{ label?, params, days?, reason }` → the link, its `token` and `path`.
- `GET /dashboard/share-links` — my links (all links for a System Admin).
- `POST /dashboard/share-links/:id/revoke` — `{ reason }` → closes the link.
- `GET /dashboard/shared/:token` — the envelope (`label` + `params`), counts and audits the open. 404 unknown, 410 expired or revoked.

Everything goes through definer doors (`dashboard_share_create`, `dashboard_share_revoke`, `dashboard_share_resolve`) that check the right, take the reason and audit; see migration `0561_dashboard_share_links`.

## Row-level security (1120)

The table holds every token, so it is closed to the app role: row-level security is on, and pmis_app reads a row only by its exact token (the setting `app.dashboard_share_token`, empty by default, so no row). Create, revoke and resolve are definer doors and are unchanged. The caller's list is the definer door `dashboard_share_list()` (own links, all for a System Admin, no token column), with the same answer as before.

## Public share links (999686, Master item 179, contract 0.15.999686)

The same `dashboard_share_links` engine also carries public (no-sign-in) links. There is no parallel share
table or surface. Public sharing is **off by default**: `share_links.public_enabled=false`,
`share_links.allowed_targets=["dashboard"]`, `share_links.max_ttl_days=30`, `share_links.allow_contacts=false`,
`share_links.allow_prices=false`, `share_links.passcode_required_sensitive=true`,
`share_links.rate_limit_per_min=60`, `share_links.expiry_warning_days=3`, `share_links.kill_switch=false`.
An admin changes them in Settings → Dashboard → Share links (reason, If-Match, audited); the kill switch
stops every public link immediately with `403`.

- Targets: `target_kind` is `dashboard`, `report`, `report_pack` or `board_pack`, bound by `target_id` and
  optional `project_id`. Only kinds an admin allowed can be created public; report targets are off until enabled.
- A public link serves only the snapshot stored at creation, taken under the creator's own grants and scrubbed
  by a strict allowlist (999688): only enumerated dashboard/report keys and declared report columns survive —
  an unknown key is dropped however harmless it looks. Prices, costs, custody, margins, staff and contact
  details are dropped unless the admin setting **and** the link both allow that category. No internal numbers,
  files or addresses ride a snapshot without that explicit allowance. Read-only: no edit, search, internal
  navigation or AI/Ask. An interactive contractor uses the External Portal, never a public link.
- Token: 256-bit random, shown once; only its SHA-256 hash is stored or audited, and share paths are masked
  in logs. `expires_at` is mandatory (no link without expiry; public life is capped by `max_ttl_days`).
  `revoked_at`, optional `passcode_hash` (scrypt; required for sensitive targets; a new passcode is at least
  12 characters mixing two kinds, 999688 — passcodes set earlier still open their link), `max_views`/`view_count`
  and a rate limit apply: a composite link+IP window plus a whole-link window (10x the per-IP limit), so
  rotating IP cannot reset it (999688). FORCE RLS is on; the app role reads a row only by exact token hash.
- Revocation is automatic when the bound project closes or is deleted, the report pack is removed, or the
  creator is deactivated / loses dashboard view (triggers plus the hourly notification-policy tick, which
  also warns the creator before expiry and stamps expired links; no parallel cron).
- Audit: create, view, refusal, expiry, revoke, kill switch and settings changes are immutable `audit_log`
  rows with the token hash, a partially masked IP and the user agent, mirrored to the existing
  `integration_outbox`. The management screen lists active links with creator, target, expiry, views and
  state, with immediate Revoke and the kill switch.
- Public page: `GET /api/v1/public/share/<token>` (passcode by `POST` body), `noindex, nofollow` in meta and
  `X-Robots-Tag`, `X-Frame-Options: DENY`, strict CSP (`default-src 'none'; frame-ancestors 'none'`).
  Answers: `410` expired/revoked/view-limit, `403` kill switch or public sharing off, `404` guessed token or
  swapped target/project, `429` rate limit, `401` passcode required.

Carried from the held carriers, rebuilt on this engine (not merged as-is): from #2860 the off-by-default
switch, hash-only token, expiry/revoke, snapshot-only read and audit shape; from #2859 only the
`allow_contacts` option, off by default — no contact-sending surface, no delivery table, no external mail.
