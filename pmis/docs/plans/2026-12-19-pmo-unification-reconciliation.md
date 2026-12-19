# PMO unification — manual items and reconciliation (decision 397, item(s) 32+34)

One central register under PMO; PMO sees all it is allowed, a project sees only its own records filtered server- and database-side. Site Hub and the plan stay under the project; the steering committee stays above PMO. Acceptance: two projects on the one register with no leakage, closure by the specialist reflected in the plan.

## 12621 linkage wiring (repair)
- The five linkage columns land on the screen's own table `master_reconciliation_runs` (plus `ps_manual_values`/`ps_manual_plans`); no parallel `pmo_reconciliation_runs` register exists.
- Write: upload requires all five fields; `PATCH /master-import/runs/{run_id}/linkage` sets/corrects them through `mi_set_run_linkage`; manual value/plan creation requires them through their linkage doors. A partially linked record is refused in the database (all-or-none CHECK), and an unlinked legacy run cannot be applied.
- Read: `MasterImportRun` and the manual item shapes carry the linkage; the export Run sheet lists it.
- Filter: `GET /master-import/runs` and `GET /project-status/manual-items` filter by each linkage field; the `master-diffs` and `manual-items` unified filters expose all five.
- Proof: `pmo-unification-reconciliation.test.ts` writes/reads/filters two projects through the API with no leakage and refuses a partial linkage and an unlinked apply.
