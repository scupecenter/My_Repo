# ARCH46-25: general rate limit and AI cost caps

Every API route now sits under a general rate limit in Settings > Security > Limits
(`rate.global_per_minute` per signed-in person, default 1200; `rate.global_ip_per_minute`
per address, default 6000, public routes included; 0 removes either window). Counters are
the durable `rate_limit_events` windows; a refusal is 429 with `Retry-After` and a System
Log alert/audit row. The AI hard cost cap gains a monthly twin (`limits.max_cost_per_month`
in Settings > AI, 0 = unlimited) summed from the same durable `ai_calls` ledger; crossing
the alert percentage or either cap writes a System Log row and the call is refused before
it starts. #4060 untouched.

Completion (same carrier): the rates group now renders in Settings > Security > Limits (it
was stored but hidden, so the general limits could not be raised or removed from the
screen); a dead, suspended or unknown-token request counts against the per-address window;
Ask and Connect check the same daily+monthly cap before any record is read for a model
answer (deterministic Ask still answers, so the cap never cancels the feature), with the
refusal audited and never masked as an engine failure; a hierarchy override may narrow the
platform daily cap but never raise or remove it; the platform gate and the Settings > AI
cost line read the monthly cap beside the daily one.
