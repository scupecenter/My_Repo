# O&M KPI report in the Report Center (999725)

Pack 6/8: Uptime, MTTR, MTBF, SLA response + resolution, DLP aging and
on-call acknowledgement/coverage as the `om_kpi` ready report inside the
Report Center (new Operations group), computed by the one door
`om_kpi_json` over the NOC event, ticket and on-call source tables
(door tables, forced RLS, ingest doors only). Every ratio is NULL when
N = 0. Targets and DLP bucket edges are Settings key `om.kpi`. No
parallel dashboard.
