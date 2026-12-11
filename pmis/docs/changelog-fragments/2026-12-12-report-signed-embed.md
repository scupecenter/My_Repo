# Signed embed for the executive portal (R1-9, 10144)

- A signed embed is now the hand-on link for the executive portal (H-16, P1-12): a signed, revocable,
  expiring envelope for one saved-view report, read-only and row-restricted per viewer. The refused public
  link is never built.
- `POST /reports/embeds` creates an embed (named role + reason, sharing lock and export lock apply); the
  token is shown once only. `GET /reports/embeds` lists the caller's embeds, `POST /reports/embeds/:id/revoke`
  revokes one, `GET /embed/reports/:token` opens one as the signed-in viewer, inside the embed row scope.
- Every create / revoke / first open is audited; every open is a row of the detailed open log (time + hashed
  network address). The `reports.embed` setting is off by default.
