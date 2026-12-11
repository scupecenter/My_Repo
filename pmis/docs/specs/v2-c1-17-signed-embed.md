# C1-17 — Share tightening: view limit + password on signed embed (migration 10324)

Combined proposal v2, wave 0. Depends on R1-9 (signed embed). The public
link is REFUSED (ADR 0016 §7): both items apply to the SIGNED EMBED only,
never to a public link.

## Items covered

- View limit per signed embed.
- Optional password on a signed embed.

## Database (migration 10324)

- Settings key `reports.signed_embed` with guarded triggers, a strict
  write door (`admin_set_report_signed_embed`, System Admin + reason +
  If-Match + audit) and a lenient reader. Defaults: `max_views_cap` 1000,
  `min_password_length` 8, `max_failed_attempts` 5, `lock_minutes` 30,
  `rate_per_minute` 30, `notify_at_pct` 80. The read door prefers
  `reports.config -> 'signed_embed'` when R1-2 lands.
- `report_signed_embeds` (the signed-embed store): token (20–64 chars,
  random), report key, label, frozen snapshot JSONB + as_of + row_count,
  created_by / revoked_by, expiry, `max_views` (NULL = no limit, 1–1000),
  `open_count`, `last_opened_at`, `limit_notified_at`, `password_hash` +
  `password_salt` (salted scrypt hash — never plaintext), `failed_attempts`,
  `locked_until`. `report_embed_open_attempts` (hashed address + token, for
  the 30/minute rate limit; addresses are stored hashed, never raw).
- Doors: `report_embed_create` (reports.share or System Admin; the share
  lock is asserted by the API, as for dashboard shares), `report_embed_list`
  (live counter + password flag, never the hash),
  `report_embed_set_password` / `report_embed_remove_password` (creator or
  System Admin; rotation invalidates the old password immediately and
  clears the lockout), `report_embed_set_limit` (at most the configured
  cap, never below the opens already counted), `report_embed_revoke`,
  `report_embed_meta` (public-page envelope: label + password flag, counts
  no open, returns no snapshot), `report_embed_password_salt` (public
  resolve path only: the API hashes the supplied password with this salt),
  `report_embed_resolve` (no session: rate limit first, then not_found /
  gone for unknown / revoked / expired, password challenge, atomic
  `UPDATE ... WHERE open_count < max_views` so concurrent opens cannot
  pass the limit; at the limit the embed revokes itself, audits
  `report_embed_limit_reached` and notifies the creator; at 80% it
  notifies once).
- Notifications (in-app, to the creator): `report_embed_limit_reached`
  (80% and reached) and `report_embed_locked` (after failed password
  attempts). Failed opens are security audit events (never with the
  password).

## API (`pmis/apps/api/src/reports/report-signed-embed.*`)

- Management: `GET/PUT /reports/signed-embeds/settings` (If-Match),
  `GET /reports/signed-embeds`, `POST /reports/signed-embeds`,
  `POST …/:id/password`, `DELETE …/:id/password`, `PUT …/:id/limit`,
  `POST …/:id/revoke`.
- Public (no session, `@Public()`): `GET /public/reports/:token` (the
  envelope) and `POST /public/reports/:token/open` (the password travels
  in the JSON body, never in the URL). Both answer `Cache-Control:
  no-store` and `X-Robots-Tag: noindex, nofollow`; the strict CSP is set at
  the app level. A missing password or a wrong one answers 401
  (`unauthenticated`, with `reason` + `attempts_left`); a locked embed
  answers 403 (`action_forbidden`, with `reason: locked` + `locked_until`);
  revoked / expired / limit-reached answers 410; unknown token 404; over
  the rate limit 429.
- The token is a bearer secret: it is returned once, at creation, and
  never again in the list. The public page URL is
  `/public/reports/<token>`; the page itself is owned by R1-9/H-16 (the
  executive portal), reading the meta + open endpoints defined here.
- Permission `reports.share` added to the `reports` module in
  `permissions/catalogue.ts`, and to the `PermissionAction` enum (guarded).
  Notification kinds `report_embed_limit_reached` and
  `report_embed_locked` added to `notifications.service.ts` KINDS.

## Web

- `src/api/reportSignedEmbed.ts` (react-query hooks, incl. the public meta
  + open hooks and `embedUrl`), `src/components/ReportSignedEmbed.tsx`
  (my-embeds list with the live counter, password/limit/revoke actions,
  create form, the link shown once with a copy button) + test.

## Tests

- `pmis/apps/api/test/report-signed-embed.test.ts`: pure password module
  (hash/verify, random salt, strength hint) + HTTP (settings defaults,
  create + open without a limit, view-limit enforcement + auto-revoke,
  limit below the counted opens refused, password challenge / wrong /
  right, lockout after five failures, rotation + removal, 404 on an
  unknown token) and `ReportSignedEmbed.test.tsx`.

## Notes / integration points

- NOTE for R1-9 (wave 6): this table (`report_signed_embeds`) is the
  signed-embed store the executive portal (H-16) reads. If R1-9 names its
  table `report_shares`, the merge reconciles the two names into one
  table; the doors and the token/snapshot shape are the same either way.
- The hashed open address uses `req.ip` (proxy-aware per the app
  configuration); the audit records the hashed address, never the raw one
  and never the password.
- Data-reset KEEP registration for the two new tables rides with R1-1's
  reset-list update (same family as saved views).
- OpenAPI entries ride with the schema-regeneration PR (#3817, held last);
  the endpoint contract is this document.
