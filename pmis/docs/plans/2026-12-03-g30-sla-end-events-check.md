# Plan: SLA end events check (gap 30)

Spec: `docs/specs/g30-sla-end-events-check.md`. Migration 4181, contract path `GET /settings/sla-end-events`.

1. `sla_end_events_health()` (db/sql + prisma mirror, byte identical).
2. API: `endEventsHealth()` in the SLA service, one route in the SLA controller.
3. Contract path, schema.d.ts, hook, `SlaEndEventsHealth` card on the SLA rules page, EN and AR keys, mock, route lists.
4. Tests: file checks (events match the code list, read only), web test (all ok, one broken).
5. Docs, Arabic changelog fragment, handover and relations-map lines.
