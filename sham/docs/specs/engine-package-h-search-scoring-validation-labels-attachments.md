# Engine package H — search, scoring, validation/contract, labels, attachments

Migrations 9930–9934, contracts 0.15.9930–0.15.9934. Engine audit §3.9–§3.13 and the
§2 search, widget/KPI and data-quality rows. One foundational PR based on current main; no
branch owned by another package is edited (#3907 settings registry, #3360 mobile, #4015
Report Center, #3915 and the Connect chain are consumers through handoffs below).

## Boundary

Each engine is a database function family (the core) + one API door (`/engines`, thin Nest
service that only validates shape and calls the door) + a registry and a settings group in
the System Values catalogue. The shared package `sham/packages/contracts` carries the same
definitions as pure functions for web (consumed through `apps/web/src/lib/engines.ts`),
mobile and Connect, so no layer keeps its own copy of normalisation, banding, validation,
label fallback or attachment profile rules. Parallel paths are removed by consumers
registering here in merge order; this PR deletes nothing and breaks no queue.

## 9930 Search

- Registry `search_corpora` (key, bilingual labels, module, scope kind
  global/list/chat/settings/mobile, owner package, consumer state, weight, enabled) and
  index `search_index_entries` (corpus, entity, title, subtitle, href, region, body,
  normalised text, tsvector; GIN full-text and trigram indexes; one maintain trigger keeps
  normalisation and tsvector together).
- Doors: `search_corpus_register` (System Admin, reason, audited), `search_index_upsert` /
  `search_index_remove` (the one index write path), `search_corpora_json`,
  `search_engine_query`. The query owns Arabic/English normalisation (`search_norm` of
  migration 0099, reused), LIKE escaping, full-text (`simple` config over normalised text)
  and trigram fuzzy matching, ranking (exact prefix, full-text rank, similarity, corpus
  weight) and the permission/region filter: a corpus is searched only in the regions where
  the caller holds view on its module; a corpus the caller cannot read is left out.
- Seeded corpora: global sites/documents/registers/tasks/people/contractors, list
  sites/documents/registers, and handoff rows `chat.messages` (Connect), `settings.keys`
  (settings) and `mobile.global` (mobile) that their owners populate through the upsert
  door. Global and list search are the same query with a different corpus set.
- Settings `search_engine`: enabled (off by default), fuzzy_enabled, max_results (1–200), min_query_length.

## 9931 Scoring

- `score_profiles` (bands as data), `score_factors` (measure key, weight, good/bad mapping
  in either direction, minimum sample), `score_history` (total, band, RAG, coverage, factor
  lines). The company-score model generalised: factors without data or below the minimum
  sample are left out and the rest re-weighted; `score_band` is the one banding/RAG rule.
- Doors: `score_profile_save` (System Admin, reason, audited), `score_evaluate` (inputs are
  measure values the consumer read from the metrics engine; region checked against the
  profile module; history and audit written), `score_profiles_json`, `score_history_json`.
- Seeded profiles: company, data_quality, health, portfolio. Dashboard RAG, data-quality
  score, health, contractor ranking and PMO portfolio scoring become profiles; alert rules
  and widgets read the band instead of owning thresholds.
- Settings `scoring_engine`: enabled (off by default), min_coverage_pct, history_retention_days (0 = keep).

## 9932 Validation / contract

- `contract_schemas` + version history. A schema is declared once as a field list (name,
  type, required, enum, range, length, pattern); `contract_artifacts` generates the OpenAPI
  fragment, the database CHECK expression and the enum lists from that one list.
- `contract_validate` is the runtime validator every layer shares (API, web, mobile,
  Connect, import rows, form answers) with identical error paths and codes; strict unknown
  fields is a setting. Database CHECKs remain the last-line defence, generated, not copied.
- Seeded schemas: `engine.reason_input`, `engine.rag_band`, `engine.attachment_status`.
- Settings `contract_engine`: enabled (off by default), strict_unknown_fields.

## 9933 Labels / i18n

- `label_catalogue` (key, namespace, English, Arabic, source ui/entity/message/api/db,
  version). UI strings, entity labels and message templates keyed once and served to web,
  mobile, Connect, API and DB; system labels are referenced by key, user-entered bilingual
  names stay data and resolve through `label_entity_name` (the one fallback).
- Doors: `label_upsert` (System Admin, reason, audited), `label_resolve` /
  `label_resolve_batch` (locale, then English, then the key), `labels_json` with the
  missing-Arabic count in one place.
- Settings `label_engine`: enabled (off by default; off, resolution falls back to the key), require_arabic (off by default).

## 9934 Attachments

- Byte storage stays the existing single door (`documents/storage.service.ts`, cleared by
  the audit, not rebuilt). `attachment_profiles` decide owner types, mime/extension
  allow-lists, size limit, virus-scan quarantine, EXIF policy, retention and download
  audit; `attachments` is the one record over stored bytes (owner, region, storage key,
  sha256, status, scan status, retention, download count) and `attachment_downloads` the
  download register.
- Doors: `attachment_profile_save`, `attachment_register` (profile and region validated),
  `attachment_list_json`, `attachment_download_audit` (recorded before bytes are served;
  only ready/legal-hold downloads), `attachment_set_status` (quarantined → ready/rejected,
  ready → legal_hold/expired/rejected, legal_hold → ready/expired),
  `attachment_expire_due` (retention sweep; scheduling registration is a handoff to the
  Time/scheduler engine, nothing is scheduled here).
- Seeded profiles: documents, media, qc_evidence, message, signature, mobile_capture.
- Settings `attachment_engine`: enabled (off by default), quarantine_until_scan (off by default),
  default_retention_days (0 = keep).

## Relations, permissions, audit, reset

- Relations: index entries → corpus; factors/history → profile; schema versions → schema;
  attachments → profile; downloads → attachment. Owner references (search entity, score
  subject, attachment owner) are typed keys so every module attaches without a new table.
- Permissions: reads need a signed-in caller and re-check module regions in the database;
  configuration writes need a System Admin with a reason. No new permission key, role or
  grant beyond the new tables and functions. Every table is FORCE RLS with the backstop
  trigger; writes are definer-door only.
- Audit: corpus/profile/schema/label/attachment writes, score evaluations and downloads are
  audited through the one audit door in the same transaction.
- Data reset: registries and profiles are configuration (KEEP); index entries, score
  history, attachments and downloads delete with the sites part.

## Consumer handoffs (not edited here)

- Connect (chat corpus, message profile, labels, shared package), mobile #3360 (mobile
  corpus, mobile_capture profile, labels, validators), settings #3907 (settings corpus;
  engine settings groups live in the System Values catalogue and are edited on the Settings > Data > System values screen (one card per engine group, reason + If-Match + audit)), Report Center #4015
  and dashboards/widgets (score bands and metrics-fed evaluation), data quality (profile),
  documents/media/QC (attachment profiles), import/forms (contract validation). Each
  consumer registers and deletes its parallel rule in merge order.
