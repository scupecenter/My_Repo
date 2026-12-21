- AI governance in Settings > AI (9937, Master 8403-8407): evaluation gate over versioned golden
  sets (recorded runs linked to ai_calls, borderline human-review queue, activation block on
  model/prompt/provider change), model registry entries, system-prompt versioning with
  diff/approve/rollback stamped on every call, usage/cost/latency analytics with alert thresholds,
  correction feedback feeding golden-set candidates, observability trace, knowledge-source
  governance (owner, approval, review/expiry, stale/conflict, de-index, citation freshness) and
  policy routing by feature/language/sensitivity/cost/latency with sensitive local-first, audited
  fallback reason and simulation — every switch off by default. Ask caps/citations/language live
  once in `ask.features`; `ai.config.ask` keeps model tuning only.
