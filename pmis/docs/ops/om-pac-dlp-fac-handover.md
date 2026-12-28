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

## Dependency, readiness link, BIM/IFC, asset state machine

`handover_batches`, `handover_batch_items`, `handover_dossiers` and
`custody_transfers` are created once by migration 999721 (O&M PR2), which merges
before this carrier; 999722 never re-creates them, only expands them, and
refuses to run before 999721. This carrier creates only `handover_readiness`
and `handover_dlp_alerts`.

A batch may link the one `readiness_handover` register record
(`readiness_record_id`, item 33); any other register record is refused, and the
link is frozen into each dossier version. Handover items may link the real
asset row (`asset_lifecycle_id`).

BIM/IFC is a signed engineering document inside the frozen dossier manifest
(`kind: BIM_IFC` with `version`, SHA-256, `signed_by` and the sniffed
ISO-10303-21 `header_hex`); there is no parallel BIM table, and freezing the
dossier freezes the BIM entry with it.

The asset lifecycle state machine is enforced in the database
(planned -> in_service -> under_maintenance/warranty_claim -> retired ->
disposed; disposed is terminal, illegal jumps are refused), and
retirement/disposal is refused while a handover item for the asset is pending
or accepted with custody not yet transferred.

One door, one settings key (`om.handover`, OFF by default): create requires
the readiness_handover register record from the screen; BIM/IFC dossier files
are uploaded and sniffed (ISO-10303-21) and SHA-256 hashed on the server;
spare lines ride the same batch and custody lands in the one
`custody_transfers` ledger. FAC/legacy acceptance needs the O&M sign-off,
zero open critical snags and a frozen dossier.
