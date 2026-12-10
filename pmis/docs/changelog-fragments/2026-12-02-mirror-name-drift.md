Records the missing Version bullet 0.15.9675 for the prefill-from-last feature (B3; migration 0776, mirror `db/sql/775_prefill_from_last.sql`, main's name): `register_fields.prefill_from_last`, seeded on the team columns, fills a flagged column of a NEW record from the site's latest record. No file is renamed and no migration is edited.

History: this branch first carried six mirror renames (107 -> 108_f20, 545 -> 546, 560 -> 561, 775 -> 776, 1092 and 1093 -> *_settings) and the matching bullet edits; they were dropped by ruling because main's mirrors are immutable.
