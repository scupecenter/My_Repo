# FT2-11 Generators: register and tracking

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.


Design: reuse the Tools & Equipment register (0597) instead of a parallel register, so custody, site link, template TPL-TOOLS-EQUIPMENT, matrix row, data-reset part, expiry radar and mobile entry all apply. Migration 8611 adds list GeneratorFuel, category value Generator, due kind value Service and seven optional fields in a Generator section. No new table, grant or permission key; nothing is merge-held.

Tracking: run hours, fuel level and hours at last service are actual fields (history kept per record). Next service date goes in next_due_date with due kind Service, which feeds the existing radar.

Tests: apps/api/test/tools-equipment.test.ts (generator fields listed, list values present, record round trip).


## Done (verified 2026-12-09)

| # | point | evidence |
|---|---|---|
| 1 | Reuse Tools & Equipment register (0597); migration 8611 adds list GeneratorFuel, category Generator, due kind Service | apps/api/prisma/migrations/8611_generators |
| 2 | Seven optional fields in a Generator section; no new table, grant or permission key | 8611_generators header item 2 |
| 3 | Tracking: run hours, fuel level, hours at last service as actual fields with history; next service in next_due_date feeding the radar | 8611_generators; tools-equipment.test.ts |
| 4 | Test tools-equipment.test.ts (generator fields, list values, record round trip) | apps/api/test/tools-equipment.test.ts |
