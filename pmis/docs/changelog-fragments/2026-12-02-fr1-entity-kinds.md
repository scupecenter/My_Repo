## Record-types register: one catalog for references between registers (FR-1)

### Added
- One catalog of the record types that links, following, labels and the related panel point to (site, company, task, snag, document, warehouse item and others), with the names in Arabic and English and where each type opens (migration 0921).
- In Settings > Registers > Record types: editing the Arabic and English names and the active checkbox, with a reason and an audit line. Reading is for everyone signed in, and editing for the admin or by delegation.
- One function resolving (type, ID) to a record, and an entity_kinds table with RLS permissions and writing only through a SECURITY DEFINER function.

### Security
- No change to the current permissions. Nothing is deleted: a type is hidden with the active checkbox.
