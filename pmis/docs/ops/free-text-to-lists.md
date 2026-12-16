# Free text to Settings lists (FINAL-S3, migration 1153)

The internal fiber team field held typed text where the values are a short set. It is now a `list_code` field on the
`FiberTeam` catalogue in Settings > Registers > Lists, open (other values allowed) and seeded with the team names already
typed in records, so existing values stay valid; nothing is rewritten.

The other fields of the original FINAL-S3 four are already done and unchanged here: lessons `applied_to` and warehouse
`exit_kind`/`exit_reason` are Settings lists since migration 1503, and deliverables `gate_code` is the phase-gate
table-link picker since migration 1089.
