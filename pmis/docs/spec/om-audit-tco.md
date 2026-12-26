# O&M audit pack and energy/TCO (999753)

Audit packs are evidence over projects/external_parties built ONLY from
system data: `om_audit_pack_source` reads the KPI report
(`om_kpi_json`) and energy/TCO + telemetry (`om_tco_summary`) under the
caller's region scope; caller-sent rows are refused by the strict API
schema and both database doors. The stored pack is `summary.pdf` +
`data.xlsx` + `data.csv` + `manifest.json` with SHA-256 per file and
for the pack (recomputed in the database), audience
internal/customer/regulator with prices/costs/contacts/internal hidden
for external audiences, download logged, expiry and revocation enforced
by the door. Signing is optional through the KMS/HSM door; unsigned is
stated, never faked.

Energy/TCO is actual money for a named period and currency from
Settings `om.energy_tco_report` (OFF by default): lease obligations
prorated by overlap days in the settings currency only (other
currencies excluded and named, never summed), fuel litres x
`fuel_price_per_litre` and energy kWh x `energy_price_per_kwh` when
those prices are set and the component is included. The response names
currency, period, components, `tco_total`, `tco_complete` and
`missing[]` (absent sources/prices), plus telemetry display (readings,
mapped %, unmapped, latest, by metric/source) over the one
`om_telemetry_readings` table. Settings OFF by default; FORCE RLS;
can_execute=false.
