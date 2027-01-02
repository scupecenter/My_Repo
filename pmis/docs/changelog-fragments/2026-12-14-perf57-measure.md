# perf57 measurement completion (PERF-05/PERF-07)

Screen/API/DB/bundle measurement runs proven at thousands-of-projects/sites
scale with stored baselines and regression alert decisions, plus per-request
N+1 shape analysis with query-count/database-time limits (warn first, enforce
from stored settings) and no sensitive values logged. Stored hierarchical
perf57.measure settings, scoped records/events/outbox, surface inside
Settings > Data > API performance, migration 12084 with mirror.
