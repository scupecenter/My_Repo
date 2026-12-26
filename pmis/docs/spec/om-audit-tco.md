# O&M audit pack and energy/TCO (999753)

Audit packs are evidence over projects/external_parties built ONLY from
system data: `om_audit_pack_source` reads the KPI report
(`om_kpi_json`) and energy/TCO + telemetry (`om_tco_summary`) under the
caller's region scope; caller-sent rows are refused by the strict API
schema and both database doors. Creation recomputes the source in the
database and binds the pack to its `source_sha256`, datasets, actor and
region; an empty region scope is closed. The stored pack is
`summary.pdf` + `data.xlsx` + `data.csv` + `manifest.json` with SHA-256
per file and for the pack (recomputed in the database), audience
internal/customer/regulator with prices/costs/contacts/internal hidden
for external audiences. Download (Web ZIP button in the Report Center)
and revoke re-check actor + pack region, downloads are logged with
actor/region, and expiry/revocation are enforced by the door. Signing
is through the KMS/HSM door only: required signing without a real
signature + key reference refuses, a claimed signature while signing is
off refuses, unsigned is stated, never faked.

Energy/TCO is actual money for a named period and currency from
Settings `om.energy_tco_report` (OFF by default): lease obligations
prorated by overlap days in the settings currency only (other
currencies excluded and named, never summed), fuel litres x
`fuel_price_per_litre` and energy kWh x `energy_price_per_kwh` when
those prices are set and the component is included, with no double
count: energy generated from counted fuel is not priced again (energy
cost applies only where no fuel was counted for that site/asset). The response names
currency, period, components, `tco_total`, `tco_complete` and
`missing[]` (absent sources/prices), plus telemetry display (readings,
mapped %, unmapped, latest, by metric/source) over the one
`om_telemetry_readings` table. Settings OFF by default; FORCE RLS;
can_execute=false.
