# O&M OSS, energy, permits, PTW/LOTO, windows (999751/999752)

Existing registers only. Alarms land in om_noc_events (dedupe_key unique
while open, occurrence_count grows, unmapped queue). One
om_telemetry_readings table serves telemetry/manual/invoice/OSS; fuel
dispensing links its Warehouse movement (counted once in TCO); anomaly is
an Outbox proposal only. Lease/permit obligations reference pmo_contracts,
sites, projects and permits_hse records; expired mandatory permits gate
readiness/PAC with EM/P1 exception. PTW/LOTO guards are database triggers.
Maintenance windows/change freeze gate scheduled change with authority
matrix or EM/P1 exception, enforced by DB triggers on planned tickets and
PAC readiness. Predictive telemetry (item 18, om.telemetry OFF) compares
recent-half vs baseline-half averages per mapped site/asset+metric and
emits one deduped explainable Outbox proposal per day; no ticket/PM/cost
auto-created. Item 36: #977/#3106 unique fields (category, title,
description, reported/due, resolution, warranty/contractor/as-built links,
spares, remark, asset/serial) live on om_tickets with FK RESTRICT. All settings OFF by default; FORCE RLS door
tables; no actor = no rows; AI can_execute=false.
