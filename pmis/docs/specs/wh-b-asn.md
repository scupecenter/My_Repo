# Warehouse advance shipping notice (b)

Contract 0.15.3450, migration 3450 (mirror db/sql/3450_wh_asn.sql). Stacked on (a) #1961. Nothing was run locally. CI is the gate.

- Expected item lines of a shipment before it arrives, keyed by the Shipment No. (P1 field), typed or pasted by hand. No EDI.
- Setting `warehouse.asn` (off by default): enabled, tolerance_pct. Changed only through `admin_set_wh_asn`.
- `wh_asn_lines` (new table, closed definer door), written only by `admin_save_wh_asn` (replaces the lines of one shipment; item master right, reason, step-up, audited).
- Receipt pre-fill: the receipt form button "Fill from the expected lines" loads them as lines (`wh_asn_prefill`). The user can still change anything.
- Automatic variance (`wh_asn_variance`): per item, expected against received over all not cancelled receipts of that Shipment No. and their parts: matched, short, over, unexpected, not received. A difference inside the tolerance is matched. Derived on read, so always current; the stock rules are not changed.
- Web: Warehouse > Receive: ASN panel (load, edit, save, variance table); Settings card. EN + AR. API: GET/PUT asn-settings, GET asn, PUT asn/{shipment_no}, GET asn-variance.

## New for approval
New table `wh_asn_lines`; setting `warehouse.asn`; functions wh_asn_state, admin_set_wh_asn, admin_save_wh_asn, wh_asn_prefill, wh_asn_variance (EXECUTE to pmis_app per the admin_set_* convention). No new permission key.
