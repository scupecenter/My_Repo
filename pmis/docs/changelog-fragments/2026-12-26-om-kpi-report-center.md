# O&M KPI report in the Report Center (999725)

Pack 6/8: Uptime, MTTR, MTBF, SLA response + resolution, DLP aging,
on-call acknowledgement/coverage and telemetry display as the `om_kpi`
ready report inside the Report Center (new Operations group), computed
by `om_kpi_json` over the NOC event, ticket and on-call tables owned by
999724 (this carrier adds KPI columns only, creates no duplicate table).
Every ratio is NULL when N = 0. Targets and DLP bucket edges are the
one Settings key `om.metrics`, OFF by default. No parallel dashboard.
