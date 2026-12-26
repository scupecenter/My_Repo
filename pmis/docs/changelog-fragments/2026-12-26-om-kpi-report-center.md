# O&M KPI report in the Report Center (999725)

Pack 6/8: Uptime, MTTR, MTBF, SLA response + resolution, DLP aging,
on-call acknowledgement/coverage and telemetry display as the `om_kpi`
ready report inside the Report Center (new Operations group), computed
by the one engine `om_metrics_engine` (formatted by `om_kpi_json` and
the project snapshot door) over the NOC event, ticket and on-call
tables whose unified `CREATE TABLE IF NOT EXISTS` definitions are
shared with 999724, so either carrier lands first. One DLP source
(DLP-flagged tickets), one ingest door refused while OFF, empty
region scope closed.
Every ratio is NULL when N = 0. Targets and DLP bucket edges are the
one Settings key `om.metrics`, OFF by default. No parallel dashboard.
