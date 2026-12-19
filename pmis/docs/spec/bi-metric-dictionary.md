# BI metric dictionary

Companion to `docs/spec/bi-feed.md` and `docs/spec/bi-feed-sync.md`. The feed stays read-only, off by default, gated, capped and audited exactly as there.

## What it is
The meaning of every metric the feed exposes, in English and Arabic, so a BI report names a measure the way the system means it. `GET /bi/dictionary` answers one entry per dataset the caller may read:

```
{ entries: [ { key, group, title_en, title_ar, metrics: [ { code, description_en, description_ar, unit? } ], deletes } ] }
```

- `metrics` is the curated list of the dataset's measures: the column code, what it means, and a unit (`count`, `percent`, `days`, a currency code; omitted for a plain number).
- `deletes` says whether the dataset has a `<key>__deletes` companion (docs/spec/bi-feed-sync.md), so a client knows whether deletions reach it incrementally or only through a full read.

## Where it lives
The dictionary is code, not data: `apps/api/src/bi/bi-metric-dictionary.ts`, a typed list reviewed like every other change. The Report Center source (step 3) appends one entry per dataset as it connects them. A dataset with no entry yet serves `metrics: []`, never an error, so the endpoint is useful from day one and never lies about a metric.

## Rules
- Same gate, token scope (`reports:bi_read`, the `/bi` prefix covers it) and per-read audit as every feed read; the audit row's dataset is `dictionary`.
- No setting of its own: it is on exactly when the feed is on, and says nothing the dataset list does not already say.
- Descriptions are user-facing text, so they come in both English and Arabic.
