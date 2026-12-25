# O&M operations: PM/CM/EM dispatch, SLA and spare parts (999615, O&M 5/8)

Fault work runs on the existing `corrective_work_orders` register. A record
declares `om_kind` PM (preventive), CM (corrective) or EM (emergency), a
`fault_category`, and the dispatch stamps `dispatched_at`, `responded_at` and
`restored_at` with `dispatch_team_ref`. Policy is
`rules.work_orders.om` in the register definition (Settings > Register
rules): response/restore SLA hours per kind (seed PM 72/168, CM 24/72,
EM 1/4), fault-category and dispatch-team requirements, the contract-tag
requirement and the return-over-issued block. The same gates run on save,
submit and approve; a legacy work order without an O&M kind is untouched.

Spare parts live inside Warehouse. There is no `om_spare_parts` table: a part
is a `warehouse_items` row flagged `is_spare_part` with `spare_category`,
`min_qty` and `max_qty`; reorder level/quantity reuse
`warehouse_reorder_limits`. Issue and return to a work order are ordinary
warehouse movements (te_dn/te_rn, approved through the Warehouse register,
stock posts on final approval) whose lines are tagged with contract, site
(the movement site), quantity, serials, lots, the work order and a
disposition (issued/installed/consumed/damaged/returned/surplus). A return
above what the work order still holds is refused, as are serial-count and
lot-quantity mismatches.

Material reconciliation is derived from posted movements per item, contract
and site: contractual, received, issued, returned, installed, consumed,
damaged, surplus, remaining on site and remaining contractual, with every
imbalance flagged. BOMs are `wh_boms`/`wh_bom_lines` beside the item master
(asset/site/contract scoped, qty_per plus scrap, mandatory lines); the
explosion reports required quantity against available stock.

API (tag `warehouse`): `GET /warehouse/om/dispatch-board`,
`POST /warehouse/om/work-orders/{id}/dispatch`, `GET /warehouse/om/spare-parts`,
`PUT /warehouse/om/spare-parts/{itemId}`,
`POST /warehouse/om/work-orders/{entityId}/materials/issue|return`,
`GET /warehouse/om/material-reconciliation`, `GET|POST /warehouse/om/boms`,
`GET /warehouse/om/reorder-candidates`.
