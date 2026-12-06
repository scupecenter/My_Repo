# Warehouse discrepancy reason codes (c)

Contract 0.15.3470, migration 3470 (mirror db/sql/3470_wh_discrepancy.sql). Stacked on (b) #1963. Nothing was run locally. CI is the gate.

- Setting `warehouse.discrepancy` (off by default): enabled, the list of reason codes (default Short, Over, Damaged, Wrong item, Other). Changed only through `admin_set_wh_discrepancy`.
- `wh_discrepancies` (new table, closed definer door): shipment no., item, reason code, quantity, note, claim status (open, claimed, resolved). Written through `admin_save_wh_discrepancy` (item master right, reason, step-up, audited). The code must be on the list when the list is not empty.
- Linked to (b): `wh_discrepancy_suggest` lists the not matched lines of the ASN variance with a suggested code and quantity; one press records it.
- Report `wh_discrepancy_report`: rows and totals per reason code and claim status, for supplier claims and KPIs. The rows carry no region, so only a reader without a region limit sees them (never wider than the warehouse view).
- Web: Warehouse > Receive panel "Receipt discrepancies" and a Settings card. EN + AR.

## New for approval
New table `wh_discrepancies`; setting `warehouse.discrepancy`; functions wh_discrepancy_state, admin_set_wh_discrepancy, admin_save_wh_discrepancy, wh_discrepancy_suggest, wh_discrepancy_report (EXECUTE to pmis_app per the admin_set_* convention). No new permission key.
