# Ask semantic index: embeddings over documents and the collaboration data (ITEM-ASK-SEMANTIC-INDEX)

Status: **design spec**, ready for build. Priority 3 of the Ask approved items (Ahmed 01:20): a semantic (embeddings) index for documents, plus Connect messages, Mail, Calendar and dashboard data ingested as readable types **behind the same gates** - row security, field masking, the `ai_calls` audit and the caller's own read scopes. Builds over the Ask foundation line (#1770 -> #3791 -> #3798 -> #3799 -> AI-INT E/F/G). Migration number from Main at build time; contract label matches it. The full-settings condition (Ahmed 01:20): one door per capability in Settings, OFF by default, separate control.

Open questions settled by Ahmed's standing rule (safest, most complete, most accurate); decisions recorded in place.

## The one rule everything hangs on
**The index never answers. It only ranks.** A semantic search returns candidate ids; every candidate is then read through the AI record reader **as the calling user** (row security decides, masked fields are omitted, hidden records are 404s) before anything reaches the prompt. So a permission change, a revoked right, a new mask - all effective immediately, with no re-index, because the index is never trusted for visibility. Recorded decision: this is what "behind the same gates" means, and it is non-negotiable in every layer below.

## Settings and gates (OFF by default, separate control per capability)
- `ai.config.features.semantic_index` (boolean, default **false**) - the master switch, joining the feature list exactly as `ask` did in 9588 (`ai_cfg()` + `admin_set_ai_config()` patched in place). `ai_calls_feature_check` widened with `'semantic_index'`: every embedding call is an audited `ai_calls` row like any feature call.
- New guarded setting `ai.semantic` (the `ai.reader` pattern of 9587: guarded-key triggers, changed only through `admin_set_ai_semantic` - `ai` edit right for all regions, reason, If-Match, audit row `ai_semantic_update`):
  - `sources`: `{documents: false, messages: false, mail: false, calendar: false, dashboards: false}` - **the per-capability doors, each OFF on its own**. One source can run without the others.
  - `embedding_dim` (384..3072, default 1536; changing it requires a re-index, surfaced in the door answer).
  - `chunk_chars` (500..4000, default 1200) and `chunk_overlap` (0..400, default 120).
  - `max_candidates` (1..100, default 20): the most index hits one ask may re-read.
- Dependency: `semantic_index` serves `ask` and `nl_search`; saving it on while both are off is refused at the config door (refuse-not-cascade, same stance as ASK-MEMORY).
- The provider entries of 1661 gain an optional `embeddings_model` per provider (default `""` = embeddings not configured: the feature switch saves but ingestion reports `not_configured` and indexes nothing). The endpoint rule of 1661 is unchanged: external embeddings calls need `external_allowed`, local stays inside the network. Every embedding call is an `ai_calls` row (feature `semantic_index`, byte counts, status).

## Storage (new door tables; PostgreSQL 16 + pgvector)
- Migration: `CREATE EXTENSION IF NOT EXISTS vector;` (recorded decision: pgvector is the safe complete choice - indexable, in-database, no new service; the install notes name it a deploy prerequisite like the existing extensions btree_gist/pgcrypto, and the migration raises a clear error if the extension is unavailable, pointing at the prerequisite).
- `ai_semantic_chunks`: `id uuid pk`, `source_kind text CHECK IN ('document','message','mail','calendar','dashboard')`, `source_id text not null` (the entity id; text because the kinds differ), `chunk_seq integer not null`, `content text not null` (<= 4000 characters, **masked fields already omitted at ingest** - the index never holds a masked value), `embedding vector(1536)` (dim from `ai.semantic.embedding_dim`; a CHECK enforces `vector_dims(embedding) = the configured dim`), `region_id uuid null` (pre-filter hint only, never trusted - the reader decides), `source_updated_at timestamptz not null` (the source's own stamp, for re-embed-on-change), `created_at`, unique `(source_kind, source_id, chunk_seq)`.
- `ai_semantic_state`: one row per `source_kind`: the ingestion watermark (`last_seen_at`), `last_run_at`, `last_status`, `indexed_count`. Door table like the rest.
- HNSW index on `embedding` (`vector_cosine_ops`); a plain index on `(source_kind, source_id)` for the tombstone sweep.
- Both tables: ENABLE + FORCE RLS, one definer-only policy each (guarded sham_/pmis_ role names per the 9157 pattern), dual REVOKE in `app_grants.sql` (`sham_app, pmis_app`) with the comment naming the doors, `data_reset_plan()` patched in place (both wiped on reset - derived data, rebuilt by ingestion), `pmis_reset_owner` SELECT + DELETE, the `data-reset.md` row.

## Doors (functions; the app role holds no table grant)
- `ai_semantic_search(p_query_vec vector, p_kinds text[], p_limit integer) -> setof (source_kind, source_id, score)`: the read door. Gate: signed-in actor or a signed job; `features.semantic_index` on. Note what it does NOT do: no visibility filtering by itself - ranking only, per the one rule.
- `ai_semantic_upsert(p_rows jsonb) -> integer`: the ingest writer; signed job context only (`app_ctx_get('job_name')` = the ingestion job), refuses any actor call.
- `ai_semantic_forget(p_kind text, p_id text) -> integer`: tombstone delete; job context only.
- `admin_set_ai_semantic(p_body jsonb, p_reason text, p_version integer)`: the settings door, 9587-shaped.
- `ai_semantic_status() -> jsonb`: per-source counts and last-run state for the Settings page (admin part of `ai_state()` gains it; the public part gains only the boolean).

## Ingestion (jobs; masked at build; tombstoned at delete)
- One tick per source kind in `job_registry` (`ai_semantic_ingest_documents`, `_messages`, `_mail`, `_calendar`, `_dashboards`; each hourly, on by default but **inert while its source switch is off** - recorded decision: the tick registry row exists so Settings shows it like every tick; the source switch is the real gate). Watermark pattern: each tick pulls sources changed since `ai_semantic_state.last_seen_at`, chunks, embeds, upserts, advances the watermark. A source whose `source_updated_at` is unchanged is skipped; a changed one is re-chunked wholesale (chunks are cheap; correctness over cleverness).
- **Masking at ingest**: chunk text is built from the same field set the AI reader would show a fully-entitled reader, minus `privacy.masked_fields` (scope `ai` or `both`, migration 1843) - omitted, never a placeholder. The redact[] list of 1661 is then applied to the chunk text before embedding, the same pass as any call.
- Tombstones: a daily sweep (`ai_semantic_tombstones`, reusing the 1842 BI-tombstone stance) deletes chunks whose source vanished; per-source deletion hooks enqueue `ai_semantic_forget` where the source module already emits one.
- Per-source shapes:
  - **documents**: the document's extracted text (the doc_reading path's extraction, extended by ITEM-ASK-MEDIA-PDF when it lands), title and type code. Region id carried as the pre-filter hint.
  - **messages** (Connect): the message body, channel/conversation id as source grouping. Ingested regardless of the Connect items' own switches - those gate the chat features, this gates the indexing. Private conversations are indexed but never leak: the re-read step checks the caller's membership per message at retrieval time (recorded decision: message sources are re-verified against the caller's conversation membership, the messages-module read rule).
  - **mail**: subject and body of mailbox items the mail module serves; the re-read uses the mail module's own visibility.
  - **calendar**: event title, notes, attendee names (masked fields applied); re-read per the calendar's visibility.
  - **dashboards**: the text rendering of each dashboard card (title + current figures), refreshed on its tick; marked derived; the re-read re-derives the card as the caller, so a figure the caller may not see is never quoted.

## The ask path with the index (contract, additive)
- `POST /ai/ask` body gains optional `semantic: boolean` (default false). When true and the feature is on: the question is embedded (one audited `semantic_index` call), `ai_semantic_search` ranks up to `max_candidates` hits across the caller-enabled source kinds, each hit is re-read through the reader as the caller, the surviving rows join the prompt exactly like reader records today (and the citations spec: they are the `sources` of the answer). Index hits the caller may not read are silently dropped - they never appear in sources, counts or wording (no existence leak).
- `nl_search` gains the same optional semantic pass behind the same switch (recorded decision: one switch serves both, the per-capability separation lives in the source toggles).
- New 422 codes: none. `semantic: true` while the feature is off is the same refusal any off feature gives today.

## Caps and budgets (recorded decisions)
- Every ask with semantic costs: 1 embeddings call + the model call, both `ai_calls` rows, both counted by `per_user_daily`/`global_daily` - no new budget.
- Ingestion embeddings calls run under the job context and count toward `global_daily` only.
- `max_candidates` 20 default; a re-read that survives fewer rows simply answers with fewer sources.

## Privacy stance (the audit trail a reviewer walks)
1. Ingest: masked fields omitted, redact[] applied, then embedded.
2. Store: door tables, RLS forced, app role revoked, wiped on reset.
3. Retrieve: ranking only; the reader re-reads as the caller; hidden rows dropped without a trace.
4. Call: every embeddings and model call an `ai_calls` row; prompt text only with `keep_text` on.
5. Off: `access: off` kills everything at once; each source switch off stops its ingestion at the next tick and the ask path skips the kind.

## Web
- Settings > AI: the `semantic_index` feature switch, the five source toggles, the embeddings model per provider, the status block (per-source counts, last run, dim, re-index hint when dim differs from stored vectors). Reason + If-Match + audit as every AI settings save.
- Ask panel: a "search semantically" affordance when the feature is on; answers cite sources as today, semantic hits among them, no special badge (recorded decision: a source is a source; the citations spec already covers it).
- i18n en/ar; mocks; Settings tests next to `AiSettings.test.tsx`.

## Tests
- DB security case (tests/db-security): ENABLE+FORCE RLS on both tables, definer-only policies, app role holds nothing, `ai_semantic_upsert` refuses an actor call, `ai_semantic_search` refuses while the feature is off, masked field codes never appear in stored chunks (a seeded record with a national_id is chunked and the value is absent).
- API: end-to-end with a fake provider - ingest a document, ask semantically, the answer cites it; a second user without the document's region gets no hit and no leak; a masked field never reaches the fake provider; a permission revoked between ingest and ask drops the hit (the one rule); tombstone sweep removes a deleted source; dim-change save reports the re-index requirement.
- Web: toggles and status block; the ask flow with semantic on/off.

## Build notes
- One migration (number from Main), prisma migration and db/sql mirror byte-identical; `ai_cfg()`/`admin_set_ai_config()` rebuilt from live text with only the `semantic_index` lines added; stacked on the ask line's head at build time.
- Deploy prerequisite to surface in the PR body and install docs: pgvector on the database (PostgreSQL 16).
- Gates on sight: db-grants checker (new tables into the F5 inventory), RLS coverage, contract lint, the schema.d.ts delta-only rule.
