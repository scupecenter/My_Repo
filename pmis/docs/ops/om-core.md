# O&M core: dual custody and Batch Handover (999721)

Off by default. A System Admin enables O&M once in Settings (the one
`om.*` family, master switch `om.enabled`, reason, step-up, If-Match,
audited) and sets the default transfer trigger, DLP
months and expiry alerts, the FAC critical-snag gate, DLP fault routing
and the customer-site hierarchy switch.

The site row and `sites.project_id` never change at handover. Custody is
an append-only history (`custody_transfers`) keyed by site and discipline
(CW, TE, POWER, FIBER, FULL_SITE) with two axes: `contract_owner` and
`operational_custody`. Legacy sites start `LEGACY_UNVERIFIED` at
DELIVERY/DELIVERY; only a signed `LEGACY_HOTO_BACKFILL` batch moves them.

Batch Handover is Send -> Review -> Confirm. Each item (a site/discipline,
or a spare part over the existing Warehouse) is decided independently:
ACCEPT, ACCEPT_WITH_SNAGS, or REJECT with a reason. Confirm is one atomic
transaction: accepted items freeze a dossier (links + hash + version,
immutable after signing) and append a custody transfer; rejected items
stay in DELIVERY. Re-confirming changes nothing. PAC starts DLP and moves
operations to OM while the contract stays with Delivery; FAC needs the
O&M technical sign-off and zero open critical snags, then moves both axes
and opens retention-release eligibility. Events go through the one
existing Outbox; every step is audited; FORCE RLS and project isolation
apply to every table. Identities reuse `pmo_contracts`,
`external_parties` (type `customer`) and `warehouse_serials`.
