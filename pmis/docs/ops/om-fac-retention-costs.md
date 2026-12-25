# O&M FAC, retention and costs (999726, PR7 of 8)

Final Acceptance (FAC), retention release, warranty fault routing,
CAPEX/OPEX and financial material reconciliation. Off by default (`om.fac`).

FAC issuing requires no open critical fault in scope and DLP ended, or a
System Admin waiver with reason and step-up. Issuing ends contract custody:
an append-only `om_custody_transfers` row moves contract_owner custody to
operational_custody (OM) — the dual-custody model by site and discipline.

Retention releases only against an issued FAC, up to the configured percent
of the retention total minus prior commitments, carrying the existing PO/IPC
references from the payment-milestone carrier #4452 (999997) instead of a
parallel finance ledger. The requester never approves or releases their own
release. Release emits through the one Outbox.

Warranty routing: a fault under an open warranty/DLP claim, or before FAC
while DLP runs, routes to the contractor as exactly one
corrective_work_orders entry draft (idempotent); otherwise it stays an O&M
fault.

Cost lines are CAPEX or OPEX per project/fault/contractor with a custody
holder. Material reconciliation is financial: variance quantity and value
are generated columns (issued - returned - consumed, times unit cost), and
a line with variance beyond tolerance closes only with a reason and
second-person approval.

API: `GET/PUT /settings/om-fac`, `POST /om/fac`, `PATCH /om/fac/{id}`,
`POST /om/retention-releases`, `PATCH /om/retention-releases/{id}`,
`POST /om/faults/{id}/routing`, `POST /om/cost-lines`,
`PATCH /om/cost-lines/{id}`, `GET /om/cost-summary`.
