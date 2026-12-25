# O&M PAC/DLP/FAC handover (999722, O&M/ALM PR3)

Batch handover per site + discipline on the same site row and the same `project_id`
(never changed by this carrier). CW and TE are independent partial handovers: a TE
item never enters a CW batch and vice versa. Off by default (`om.handover`); a System
Admin enables it with reason, step-up and If-Match, audited.

## Triggers

- `PAC` — provisional acceptance: starts the DLP (`dlp_months`), moves OPERATIONAL
  custody DELIVERY -> OM for accepted items, opens Hypercare, emits `pac_issued`.
- `HOTO` — explicit operational hand-over: OPERATIONAL custody moves, no DLP.
- `FAC` — final acceptance: needs its decided PAC parent batch of the same site and
  discipline, cannot predate the DLP end, ends CONTRACT custody, emits `fac_issued`.
- `LEGACY_HOTO_BACKFILL` — stays `LEGACY_UNVERIFIED` until a signed dossier freezes
  it; finalize is refused while unverified.

## Decisions and custody

Every item is decided independently `ACCEPT` / `ACCEPT_WITH_SNAGS` (snag references
required) / `REJECT`, always with a mandatory reason. Rejecting 1 of 5 gives
`PARTIAL_HANDOVER`; custody (`custody_transfers`, append-only dual custody by site +
discipline) is written atomically at finalize for accepted items only — a rejected
item keeps its custody and gets no ledger row. A repeat finalize creates nothing.

The asset-custody core (PR2) is not on main yet: `custody_transfers` is the compatible
integration point, not a copy of PR2, and this carrier does not claim that merge.

## Dossier, readiness, alerts

`handover_dossiers` freezes a versioned manifest of links + SHA-256 hashes; the
dossier hash is computed in the database and rows are append-only (a correction is a
new version). Operational Readiness is a PASS/FAIL/NA checklist with a computed score;
Go/No-Go (`GO`/`CONDITIONAL_GO`/`NO_GO`, mandatory reason) gates PAC/HOTO finalize
while `require_go_no_go` is on; Hypercare opens at PAC/HOTO for `hypercare_days` and
exits only with exit criteria. DLP expiry alerts fire at 60/30/7 days (setting
`dlp_alert_days`) in the daily job `om_dlp_alerts`, deduped in `handover_dlp_alerts`,
emitted as `dlp_expiring` through the one Outbox with an in-app notification.

AI review (`om_handover_review`) is proposal-only with `can_execute=false`; a human
decides every item. All six tables are FORCE RLS, definer doors only.
