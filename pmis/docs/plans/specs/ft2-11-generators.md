# FT2-11 Generators: register and tracking

Design: reuse the Tools & Equipment register (0597) instead of a parallel register, so custody, site link, template TPL-TOOLS-EQUIPMENT, matrix row, data-reset part, expiry radar and mobile entry all apply. Migration 8611 adds list GeneratorFuel, category value Generator, due kind value Service and seven optional fields in a Generator section. No new table, grant or permission key; nothing is merge-held.

Tracking: run hours, fuel level and hours at last service are actual fields (history kept per record). Next service date goes in next_due_date with due kind Service, which feeds the existing radar.

Tests: apps/api/test/tools-equipment.test.ts (generator fields listed, list values present, record round trip).
