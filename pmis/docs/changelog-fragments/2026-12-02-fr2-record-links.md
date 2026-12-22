## One store for links between records and link types (FR-2)

### Added
- The `link_types` table (link types, in Arabic and English, with the from-type and to-type from the record-types catalogue) and the `record_links` table: a derived mirror of record links written only through the `record_links_sync` function (migration 0922).
- In Settings > Registers > Link types: editing the name, the enable checkbox and the order, with a reason and an audit line.
- Reading one record's links from the interface, with no change to the current link fields in the registers.

### Security
- Both tables have RLS permissions and writing only through SECURITY DEFINER functions. Nothing is deleted: a type is hidden by the enable checkbox.
