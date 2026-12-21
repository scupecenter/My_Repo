## U-26: Renamed Master headers in the single alias table

### Added
- `master_header_aliases` became rows in `entity_aliases` of kind `master_header`, appearing in `GET /import-aliases?kind=master_header` (read only). The old import reads from them and the check stays literal. No new table, permission or settings key.
