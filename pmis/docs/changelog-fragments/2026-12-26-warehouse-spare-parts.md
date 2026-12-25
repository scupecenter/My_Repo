## 2026-12-26 (addition): spare parts and material reconciliation inside Warehouse (migration 999726)
**Addition**
- A warehouse item can be marked as a spare part (`is_spare`) with a contract allocation quantity and contract reference. An allocation on a non-spare item, or without its contract, is refused by the API and by a database check.
- The materials flow now shows, per item, the spare flag, contract allocation, the existing reorder level with a below-reorder mark, and the reconciliation remaining quantity (issued - installed - returned; empty while the installed quantity is unknown, never a false zero).
- New read-only `GET /warehouse/spare-parts/reconciliation`: spare items only, with unaccounted and below-reorder counts. Reorder stays the existing reorder limits and alert; no parallel table.
- Handover: the Readiness & Handover register gains the SPARE_PART fields (handover state, date, receiver) in the HOTO package section.
