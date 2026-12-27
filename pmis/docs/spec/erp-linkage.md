# ERP linkage (the Integration section)

Status: approved for build, in 2 PRs (see "The 2-PR plan"). Every capability is SWITCHED OFF by default. When a System Admin activates a link, it works end to end with nothing missing except the activation itself, against any ERP.

## What it is
One standalone tab in Administration > Settings named **Integration**: the complete place to connect the system to any ERP, in both directions, with master-data ownership, stable external identifiers, two-way field and value mapping, conflict rules, retries, a sync journal, scheduling, reconciliation, health and rollback. It reuses the machinery that already works: the inbound receiver (migration 4084), the outbound webhook service (0612), personal API tokens (0890) and the BI feed (1701), master import and export, register links (0409/0410/0713), link fills (0772), link triggers (0629), the entity-related reader, alert rules, the settings hub (search, change log, bundle) and region RLS.

Non-goals: no ERP-specific code in core (per-ERP shape lives in connector templates, which are data); no SOAP adapter in core (middleware); no change to any behavior while every switch is off.

## Placement and screens (owner decision 2026-12-09)
Two homes, one internal key `integration`, i18n namespace `integration.*` (English and Arabic from the first screen):
- A STANDALONE MAIN MENU entry, label **Integration**, routes `/integration/<screen>`, holding the operations and monitoring screens: **Links** (the list of ERP links, each with a status, opening the Link editor), **Runs**, **Journal**, **Dead letter**, **Conflicts**, **Reconciliation**, **Health**, **Graph** (the relation graph). Visible to who may see the Integration settings (admin gate below); read-only screens stay readable under the view right.
- The SETTINGS TAB `integration` in `Settings.tsx`, routes `/settings/integration/<section>`, label **Integration**, holding the configuration: the **global settings** (the Settings matrix below), **Link policies** (the Link editor's channel, mapping, ownership, conflict, retry, dead-letter, schedule and masking settings of each link), **Templates**, **Identities**, **Ownership**. All sections adminOnly.
Existing screens stay where they are and are linked (alerts > outbound, security > tokens, data > imports/export/schedules/bi, identity); nothing moves in this build. Internal names (tables, doors, migration names, the permission key) keep their existing forms; labels are UI naming only. A link is the unit of activation: one row joining a channel, the registers it serves, mappings, policies and a schedule; a new link is created in test mode with every switch off. The Link editor opens from the Links screen and edits through the Settings tab's doors.

## Permissions
- Gate today: `admin.settings` (System Admin), as for the existing integration admin doors.
- One new permission key ships in PR-A (owner decision: new keys need no separate ask): `admin.integrations` (a screen of the admin module, the convention of admin.settings), so ERP operation can be delegated without full settings admin; delegation uses the existing delegate-of mechanism. Every door accepts System Admin or a delegate of `admin.integrations`; the door text also accepts `admin.settings` view/edit during the transition.
- Integration identities (service accounts) are scoped, expiring, IP-restricted machine identities; they never widen the permission catalogue and hold no module rights of their own beyond the write prefixes named on them.
- Feeds and health reads (security review 2026-12-10): the delta feed, the tombstone feed, the shared cursor reader and the per-link health JSON pass a call gate of the BI-feed shape (migration 1701): a signed representative, the `feeds.enabled` switch of `integrations.global` on, and the caller a named feed owner (`feeds.owner_ids`, saved through the existing whole-row settings door). One audit row per read (`integration_feed_read`). The per-link health read also answers the signed `integration_health` job and `admin.integrations` viewers (the Health screen), unaudited inside the admin aggregate. The outbox drain doors `integration_outbox_claim` / `integration_outbox_done` run only as the signed `integration_fanout` job and `integration_outbox_purge` only as the signed `integration_tick` job (the 9485/4296 shape; `app_ctx_get('job_name')` is signed-only). The same rule binds the automation internals: `integration_schedule_due` / `integration_run_claim` / `integration_dlq_requeue_due` answer only the signed `integration_tick` job, `integration_outbound_claim` / `integration_outbound_mark` only `integration_send`, and `integration_outbound_fanout` only `integration_fanout`; the remaining write helpers (`integration_run_begin`, `integration_run_finish`, `integration_conflict_add`, `integration_record_ref_put`, `integration_provenance_write`, `integration_identity_used`, `integration_attachment_log`) are internal to the gated doors and carry a reviewed `-- grant-gate:` note. The integration tables carry literal FORCE ROW LEVEL SECURITY (9581). Since 9999991 there is one outbox only: the doors above read and write `automation_event_outbox` (source `integration`, beside source `erp`) and the parallel table was dropped.

## Data model (all additive, migrations through the registry)
- `integration_links`: id, code, label, channel kind, register set, mode (test|live), retry policy, schedule, mask list, contract version pin, enabled, rev, archived_at. Default: enabled false, mode test.
- `register_records.external_ref` (unique per register + link): the stable external identifier. Default null; matching falls back to create-only.
- `integration_identities`: scoped machine tokens (write prefixes), expiry, IP allowlist, secret encrypted AES-256-GCM, shown once.
- `integration_value_maps`: per link (field, from value, to value).
- `integration_conflicts`: per link (record, field, incoming value, current value, state open|resolved).
- `integration_runs`: one row per sync run (link, started, finished, counts, reversible batch id).
- `register_links` gains: link type, ERP entity, ERP relation name, direction, integrity mode (report|refuse). Defaults: null / report.
- Secrets reuse the inbound key storage pattern (AES-256-GCM, shown once, rotation by overlapping active keys).

## Automation (fully automatic once a link is live)
Once a link is switched to live, it runs with no manual step. Every recurring job is automatic, has settings, and keeps a manual override.
- Scheduling: pull, push, reconciliation and health jobs run on the link's schedule (frequency, window, batch size), claimed through the existing job machinery (SKIP LOCKED, as the outbound worker). Override: run now, pause.
- Retries: automatic per the link's retry policy (backoff with jitter, max attempts). Override: retry now on any delivery or request.
- Dead letter: per-link re-queue policy (never | after a fix | every N hours, with a re-queue cap). Override: re-queue or discard per row.
- Conflicts: automatic per the register policy - erp_wins, system_wins and newest_wins resolve and log themselves; queue parks the item for a person. Override: the pick button in the Conflicts screen.
- Reconciliation: runs on schedule; mismatches raise the health alert rules. Override: run now.
- Health alerts: automatic thresholds per link (dead-letter count, failure rate, no-success-since). Override: a silence window.
- Credential expiry: automatic alerts before an identity, key or certificate expires (days-before setting), raised through the alert rules. Override: silence window; rotation itself stays a named person's act.
- The propose-not-write principle is unchanged: an automatic action that would touch an approved record goes through the proposal mechanism (new version, approval chain), never a silent write.

## The capability catalogue (A-F), the links section (G) and the closure additions (H)
Each item lists: design - default - reuse.

### A. Channels
1. REST/JSON: the existing API is the channel. Reuse whole (RFC 7807 errors with request id, ETag/If-Match, openapi contract).
2. OData read: register datasets exposed through the BI feed's OData v4 helpers, per-dataset switch. Default off. Reuse `apps/api/src/bi/odata.ts`.
3. SOAP: out of core; middleware. Default off.
4. File (folder/SFTP, CSV/XLSX): a channel kind on a link with host/path/schedule/layout; feeds the existing import staging and export schedules. Default off. Reuse master-import staging, export-schedules.
5. Email: a channel kind reusing EmailIn staging and mail outbox. Default off.

### B. Message guarantees
6. Webhook signing: exists both directions (HMAC-SHA256, constant-time compare). Reuse as-is.
7. Replay protection: inbound exists (nonce + 300s skew); outbound posts gain a unique delivery-id header. Always on, no switch.
8. Idempotency keys: `Idempotency-Key` accepted on every integration write; same key and same body returns the first result. Default: optional header. Reuse the idempotency plumbing of the bulk endpoints that already honor it.
9. Retries with backoff: per-link policy (max attempts, exponential backoff with jitter). Defaults equal today's fixed steps. Reuse both retry queues.
10. Dead letter: Dead-letter screen over the existing dead states, with re-queue. Reuse inbound_requests / outbound_deliveries.
11. Ordering: optional sequential mode per destination (one delivery in flight). Default off. Reuse the claim worker with a per-destination lock.

### C. Data semantics
12. Schema/version negotiation: per-link contract version pin; payloads stamped; a version endpoint. Default latest. Reuse the contract changelog discipline.
13. Delta sync: `updated_since` cursor and per-dataset sync token on the read side. Default off. Reuse BI feed paging and record timestamps.
14. Tombstones: deleted-since feed per register. Default off. Reuse recycle-bin queries.
15. Batch writes: the inbound receiver accepts array payloads (many records in one signed post). Default off. Reuse the ingest loop.
16. Stable external IDs: `external_ref` plus a match-mode setting per source (create|update|upsert). Default create-only (today). Reuse the field-map editor.
17. Field-level provenance: a provenance map on the record (field to source + request id), written by ingest and sync runs. Default off. Reuse the version chain and inbound_requests.record_id.
18. Conflict rules: per-register policy erp_wins|system_wins|newest_wins|queue plus the Conflicts screen. Default queue. Reuse If-Match concurrency and the data-quality queue pattern.
19. Value maps: per-link translation tables applied by ingest and by outbound payload build. Default empty. Reuse the import-aliases screen pattern.
20. Transformations: optional expression per mapping entry (constant, format, concat), validated by the existing preview. Default off.

### D. Master data and sync control
21. Ownership per field: the Ownership screen (register > field, owner this system|ERP|shared); enforced in the record editor, ingest and outbound build. Default: this system owns all. Reuse the RegisterColumns badge pattern.
22. Inbound upsert: the first UI for the existing inbound sources API, with match modes from item 16. Reuse the whole inbound service.
23. Outbound full payload: per-destination payload mode thin|full with a field picker. Default thin. Reuse the destination editor.
24. Master-data events: new outbound kinds for site, company, user and item changes; off for existing destinations. Reuse the event-kind catalogue.
25. Mapping editor: one component for both directions (dotted paths, validation against register fields, dry-run preview). Reuse the field_map schema and preview endpoint.
26. Journal: one list over inbound requests, outbound deliveries and record links, filtered by link/status/day. Reuse both tables and the ViewLog pattern.
27. Scheduling: the Runs screen (per-link schedule, last/next run, run now). Default none. Reuse export-schedules.

### E. Auth and security
28. Integration identities: the Identities screen (service accounts: scoped write prefixes, expiry, IP allowlist, shown once). Default: none. Reuse the token lookup/used infrastructure and inbound key storage.
29. OAuth2-style client credentials: covered by item 28 (client id + secret, scoped, expiring).
30. IP allowlisting: extended from inbound sources to identities. Reuse the allowlist check.
31. Secrets: exist (AES-256-GCM, shown once, rotation). Reuse.
32. Data masking: per-destination mask list (drop or hash named fields) applied in the payload builder. Default off. `mask_mode` per link: `drop` (the masked value is removed, the default, preserving the previous drop-only behaviour) or `hash` (the masked value is replaced by its SHA-256 hex digest, deterministic so the receiver can correlate records without seeing the value; a missing field stays missing).
33. Audit export: audit as a destination kind (signed webhook or file channel). Default off. Reuse outbound destinations and the system log.

### F. Operations
34. Reconciliation: per link, counts and checksums per register per period, mismatch list, export. Default off. Reuse data-quality queries and export parts.
35. Rollback: a run applies as one batch; rollback reverses its created drafts and supersedes its updates through the version chain. Default off (a button on the run). Reuse version chains and the draft intake.
36. Test mode: per-link flag unifying dry run (validate and log, never apply). Default ON for new links. Reuse the dry-run path end to end.
37. Health alerting: built-in rules (dead-letter count, failure rate, no-success-since) raising the existing alert channels. Default off. Reuse alert rules.
38. Health dashboard: the Health screen (per-link status, last success, lag, failure counts). Read-only, visible with the tab. Reuse the journal tables.
39. Rate limits: per-source per-minute and daily caps exist; the same fields come to identities and destinations. Reuse the limiter service.
40. Correlation IDs: inbound posts may carry a correlation id; it is stamped on outbound payloads and journal rows. Reuse the request-id middleware.
41. Connector templates: the Templates screen: per known ERP shape a preset of field maps, value maps, event selections and channel settings, applied when creating a link. Templates are DATA rows, not code, created and edited by the System Admin (later a delegate of admin.integrations); shipped ones seed by migration and are copied on apply, never edited in place. The template types: connector templates (the umbrella preset), format templates (EDI/IDoc/flat-file parse-and-generate definitions of the file channels), value-map kinds (currency with precision, unit of measure, plain value), payload templates (outbound full-payload field selections per register) and mapping templates (field-map presets of a register pair). In the box: the engine, the Templates screen and one neutral generic REST/JSON template; certified per-ERP packs arrive later as data. Default: none applied.
42. Pagination: exists (page/page_size caps, has_more, OData $top/$skip).

### G. Links and relationships
G1. Link catalogue: `register_links` gains ERP entity, relation name and direction columns. Default null. Reuse the catalogue and its admin doors whole.
G2. Cross-register references: exist (link pickers, filters, labels, site linked-record views). Reuse.
G3. Link types: a type column (one-to-many, many-to-one, parent-child) used by sync mapping and the graph. Default null.
G4. Cascade/ownership: per-link policy block|orphan|propose and a lifecycle-lead flag; automations propose, never write approved records in place. Default off. Reuse the fills/triggers pattern.
G5. Link import/export: the mapping editor resolves a link target by `external_ref` instead of the internal id, both directions. Default off. Reuse master-import staging.
G6. ERP-side relation mapping: per link: ERP entity, relation field, direction, sync direction, in the link editor. Reuse the register-links admin.
G7. Referential integrity: per-link mode report|refuse, enforced in record save and in ingest (unresolvable ERP links go to the conflict queue). Default report. Reuse register_link_rules() and register_link_orphans().
G8. Relation graph: the Graph view (registers as nodes, catalogue links as edges, per-record neighborhood). Read-only. Reuse the entity-related service and the relations map.
G9. Link-aware sync: a link_changed event kind; link fields in the mapping editor resolve external_ref both ways. Default off. Reuse the event catalogue and mapping component.
G10. Dependent links and suggestions: exist (dependent links, link suggest, derive rules). Reuse.

### H. Closure audit additions (global standards pass)
H1. EDI / IDoc payload formats: file and SFTP channels accept data-defined format templates (parse and generate X12/EDIFACT/IDoc-like flat structures) applied to the same mappings. Default off. Reuse the file channel and the mapping editor.
H2. Transactional outbox / CDC: every record change writes an outbox row in the same transaction; the delta feed, tombstones, link_changed and webhooks read the outbox, so nothing is lost and order holds per record. Default off. Reuse the outbound queue machinery.
H3. mTLS: per-link client certificates for outbound channels (stored encrypted, expiry tracked by the credential-expiry alert); inbound mTLS terminates at the edge and maps the certificate to a link. Default off. Reuse the secrets storage.
H4. Multi-entity mapping: per-link table of ERP company code to entity (records already carry entity_id). Default: the single entity, today's behavior. Reuse the entity column and its RLS.
H5. Currency and unit-of-measure mapping: typed value-map kinds (currency, unit) with precision and rounding rules, applied by ingest and payload build. Default off. Reuse value maps.
H6. Fiscal calendar / period mapping: per-link table of ERP fiscal period to date range, used by reconciliation and financial registers. Default off.
H7. Attachments and documents: per-link attachment exchange, both directions (record documents out, inbound files onto drafts), under the existing virus-scan and file limits. Default off. Reuse documents/media, file-limits.
H8. Inbound lifecycle operations: ingest accepts a per-row operation create|update|upsert|deactivate; deactivate follows the register's own retire flow, never a hard delete. Default off. Reuse the ingest match modes and record status flow.
H9. Self-service subscription API: an authenticated, scope-limited endpoint for middleware to register and inspect its own destinations and see its own journal rows. Default off. Reuse the destination service and identities.

## Rules that hold for every item
- Everything off by default; activation is per link and per capability; a capability with no link switched on changes nothing.
- Automations propose; approved records are never written in place (the fills/triggers principle).
- Every admin change: System Admin, a reason, If-Match version, an audit row, and an entry in the settings change log; the tab joins the settings search and the settings bundle.
- Region RLS and module rights apply to every read and write, for people and for identities.
- UI text in English and Arabic from the first screen.
- Contract-visible changes carry Versions entries; internal doors do not.

## Features matrix
All 61 items with their complete feature set. Screen names live in the Integration menu or the Settings tab per the placement section unless marked (existing). Permission: SA = System Admin today, IA = `admin.integrations` delegate once granted. Audit: every change is reason + If-Match + audit row + settings change log; sync events add journal rows.

| # | Status | User-visible capability | Screen | API / door | Automation | Permission | Audit trail |
|---|---|---|---|---|---|---|---|
| 1 | exists | ERP reads/writes through the REST API | none | whole API | - | module rights | request log |
| 2 | partial | Datasets queryable with OData options | BiFeed (existing) + Health | /bi with $top/$filter... | none | token scope reports:bi_read | bi_feed_read rows |
| 3 | missing | SOAP via middleware only | none | none (out of core) | - | - | - |
| 4 | partial | File exchange by folder/SFTP on a schedule | Link editor | link channel doors | scheduled pickup/drop | SA->IA | run + journal rows |
| 5 | partial | Records arrive by email | EmailIn (existing) | mail intake | mail polling (existing) | SA->IA | intake log |
| 6 | exists | Signed webhooks both directions | Outbound (existing) | outbound destinations | none | SA->IA | delivery log |
| 7 | partial | Replay-proof posts (nonce, skew, delivery id) | none | inbound receiver + outbound header | automatic | SA->IA | rejected-request rows |
| 8 | partial | Safe retries of the same write | none | Idempotency-Key on integration writes | automatic replay detection | SA->IA | idempotency rows |
| 9 | partial | Failed deliveries retry themselves | Link editor (policy) | retry policy on link | scheduled retries with backoff | SA->IA | attempt rows |
| 10 | partial | Failed items parked, re-queued per policy | Dead letter | re-queue door | auto re-queue per policy | SA->IA | dead/requeue rows |
| 11 | missing | One delivery at a time per destination | Link editor | sequential flag | enforced by worker | SA->IA | delivery log order |
| 12 | partial | Pin a link to a contract version | Link editor | version endpoint + pin | none | SA->IA | change log |
| 13 | partial | Read only what changed since a cursor | Health (lag) | updated_since + sync token | scheduled delta runs | SA->IA | feed read rows |
| 14 | partial | Read what was deleted since a cursor | none | tombstone feed | with delta runs | SA->IA | feed read rows |
| 15 | partial | Many records in one signed post | Link editor | array payloads on receiver | with ingest | SA->IA | batch request rows |
| 16 | missing | ERP ids match records (create/update/upsert) | Link editor | external_ref + match mode | in ingest | SA->IA | mapped/request rows |
| 17 | partial | See which system wrote each field | record view (provenance) | provenance map read | written by ingest/runs | SA->IA | provenance rows |
| 18 | partial | Conflicts resolve by policy or queue | Conflicts | conflict doors | auto-resolve per policy | SA->IA | conflict rows + picks |
| 19 | partial | ERP codes translate to system codes | Link editor (value maps) | value-map doors | in ingest/build | SA->IA | change log |
| 20 | missing | Mapping expressions (constant/format/concat) | mapping editor | preview with expressions | in ingest/build | SA->IA | change log |
| 21 | missing | Field ownership shown and enforced | Ownership + record badge | ownership doors | enforced in editor/ingest | SA->IA | change log + refuse rows |
| 22 | partial | Inbound sources managed in the UI | Link editor | settings/integrations/inbound (exists) | retry job (exists) | SA->IA | overview + request rows |
| 23 | partial | Full record data pushed to the ERP | Outbound (existing) | payload mode on destination | with events | SA->IA | delivery rows |
| 24 | partial | Master-data change events | Outbound (existing) | new event kinds | with changes | SA->IA | delivery rows |
| 25 | partial | One mapping editor both directions | mapping editor | field_map + preview (exists) | dry-run preview | SA->IA | change log |
| 26 | partial | One sync journal for everything | Journal | journal read door | written by all jobs | SA->IA | the journal itself |
| 27 | partial | Sync runs on schedules | Runs | schedule doors | scheduled runs, run now | SA->IA | run rows |
| 28 | missing | Machine identities with write scopes | Identities | identity doors + token auth | expiry alerts | SA->IA | token use rows |
| 29 | missing | Client-credentials style auth | Identities | as 28 | as 28 | SA->IA | as 28 |
| 30 | partial | IP allowlists on machine access | Identities + source editor | allowlist check (exists) | automatic | SA->IA | refusal rows |
| 31 | exists | Secrets encrypted, shown once, rotatable | source editor | key doors (exists) | none | SA->IA | key rows |
| 32 | partial | Fields dropped or hashed on the way out | Link editor | mask list on destination | in payload build | SA->IA | masked delivery rows |
| 33 | partial | Audit shipped to an external store | Link editor | audit destination kind | scheduled | SA->IA | audit rows themselves |
| 34 | partial | Counts/checksums compared per period | Reconciliation | recon doors | scheduled + alerts | SA->IA | recon run rows |
| 35 | missing | Undo a sync run | Runs (button) | rollback door | batch reversal | SA->IA | rollback rows |
| 36 | partial | Try everything without applying | Link editor (mode) | test-mode flag | dry-run path (exists) | SA->IA | dry-run rows |
| 37 | partial | Sync problems raise alerts themselves | Health + alert rules | health rule doors | threshold watchers | SA->IA | alert rows |
| 38 | partial | Sync health at a glance | Health | health read door | refreshed by jobs | SA->IA (read: IA) | read-only |
| 39 | exists | Rate limits on integration traffic | source/identity editors | limiter (exists) | automatic | SA->IA | 429 refusal rows |
| 40 | partial | One correlation id across systems | Journal (column) | correlation header | stamped by jobs | SA->IA | journal correlation |
| 41 | missing | Start a link from an ERP-shaped preset | Templates | template doors | apply on create | SA->IA | change log |
| 42 | exists | Paged reads with caps | none | page/page_size, $top/$skip | - | token/module rights | read rows |
| G1 | exists | Declared links between registers | Register links (existing) | settings/register-links | none | SA | change log |
| G2 | exists | Link pickers with filters and labels | record forms (existing) | link options/rules | none | module rights | read rows |
| G3 | partial | Link types (cardinality) | Register links (existing) | links.type column | used by sync | SA->IA | change log |
| G4 | partial | Linked-record lifecycle rules | Register links (existing) | cascade policy + fills/triggers | propose on approval (exists) | SA->IA | proposal rows |
| G5 | partial | Links exchanged by ERP id | mapping editor | resolve_external in ingest/build | automatic | SA->IA | mapped rows |
| G6 | missing | ERP relation names mapped per link | Register links (existing) | erp_entity/relation columns | used by sync | SA->IA | change log |
| G7 | partial | Dangling links reported or refused | Register links (existing) | integrity mode + orphans (exists) | orphan alert (exists) | SA->IA | orphan alert rows |
| G8 | partial | See the relation graph | Graph | entities/related (exists) | none | module rights | read rows |
| G9 | missing | Link changes sync as events | Outbound (existing) | link_changed kind | with changes | SA->IA | delivery rows |
| G10 | exists | Dependent links, suggestions, derive | Register links (existing) | dependent links + suggest | suggest job (exists) | SA | rows |
| H1 | missing | EDI/IDoc-shaped files parsed and generated | Link editor (template) | format template doors | with file channel | SA->IA | run rows |
| H2 | missing | Nothing lost: transactional outbox | none (Journal shows it) | outbox doors | drained by workers | SA->IA | outbox rows |
| H3 | missing | Certificate-secured channels | Link editor (cert) | mTLS config doors | expiry alerts | SA->IA | cert rows |
| H4 | partial | ERP company codes map to entities | Link editor (entity map) | entity_map doors | applied in ingest/build | SA->IA | change log |
| H5 | partial | Currency and units translate precisely | Link editor (typed maps) | typed value maps | in ingest/build | SA->IA | change log |
| H6 | missing | ERP fiscal periods map to dates | Link editor (periods) | fiscal_periods doors | used by recon | SA->IA | change log |
| H7 | missing | Attachments move with records | Link editor | attachment channel doors | with sync runs | SA->IA | file audit rows |
| H8 | missing | ERP can create/update/upsert/deactivate | Link editor (ops) | ops on receiver rows | in ingest | SA->IA | request rows |
| H9 | missing | Middleware manages its own subscription | none (API) | subscription doors | none | identity scope | subscription rows |

## Settings matrix
Every configurable value of the section, in four scopes. Nothing is hardcoded: every value below is a stored setting. Who can change: SA = System Admin (reason, If-Match, audit row, settings change log); also a delegate of `admin.integrations` once granted. Per-link settings override the global default for that link. Type legend: bool, int, enum, str, list, table (rows edited in a grid), cron.

### Global (tab-level defaults)
| Setting | Type | Default | Range | Used by |
|---|---|---|---|---|
| inbound.skew_seconds | int | 300 | 30-900 | 7 |
| idempotency.window_hours | int | 24 | 1-720 | 8 |
| retry.max_attempts | int | 3 | 0-20 | 9 |
| retry.backoff | enum(fixed\|exponential) | fixed | - | 9 |
| retry.base_seconds | int | 60 | 5-3600 | 9 |
| retry.jitter | bool | true | - | 9 |
| dlq.retention_days | int | 90 | 7-730 | 10 |
| mapping.max_entries | int | 40 | 1-200 | 25 |
| value_maps.max_entries | int | 10000 | 1-100000 | 19 |
| journal.retention_days | int | 180 | 30-1095 | 26 |
| journal.page_size | int | 100 | 10-500 | 26 |
| conflicts.retention_days | int | 180 | 30-1095 | 18 |
| rollback.window_days | int | 30 | 1-365 | 35 |
| identities.max_per_link | int | 5 | 1-50 | 28 |
| identities.expiry_days | int | 365 | 1-1095 | 28 |
| identities.rate_per_min | int | 120 | 1-600 | 39 |
| keys.max_active | int | 2 | 1-5 | 31 |
| alerts.credential_expiry_days | int | 30 | 1-180 | automation, H3 |
| health.dead_threshold | int | 1 | 0-1000 | 37 |
| health.failure_rate_pct | int | 20 | 1-100 | 37 |
| health.no_success_hours | int | 24 | 1-720 | 37 |
| correlation.header_name | str | x-correlation-id | 3-64 chars | 40 |
| outbox.enabled | bool | false | - | H2 |
| outbox.retention_days | int | 30 | 7-365 | H2 |
| subscription_api.enabled | bool | false | - | H9 |
| feed.page_cap | int | 1000 | 100-5000 | 42 |
| currency.precision | int | 2 | 0-6 | H5 |

### Per link (override of the global default; created off, test mode)
| Setting | Type | Default | Range | Used by |
|---|---|---|---|---|
| link.enabled | bool | false | - | all |
| link.mode | enum(test\|live) | test | - | 36 |
| link.channel | enum(rest\|webhook\|file_sftp\|folder\|email) | rest | - | 1,4,5 |
| link.contract_version | str | latest | a contract version | 12 |
| link.retry.* | as global | inherit | - | 9 |
| link.dlq.requeue | enum(never\|after_fix\|interval) | never | - | 10 |
| link.dlq.requeue_interval_hours | int | 24 | 1-168 | 10 |
| link.dlq.requeue_cap | int | 3 | 0-20 | 10 |
| link.idempotency.required | bool | false | - | 8 |
| link.health.* | as global | inherit | - | 37 |
| link.schedule.cron | cron | none | - | 27 |
| link.schedule.window | enum(anytime\|offhours) | anytime | - | 27 |
| link.schedule.batch_size | int | 500 | 1-5000 | 27, 15 |
| link.recon.schedule | cron | weekly | - | 34 |
| link.recon.checksum_fields | list | all mapped | - | 34 |
| link.recon.mismatch_cap | int | 1000 | 1-100000 | 34 |
| link.mtls.enabled | bool | false | - | H3 |
| link.mtls.cert | secret | none | shown once | H3 |
| link.entity_map | table | empty | ERP company code to entity | H4 |
| link.fiscal_periods | table | empty | period to date range | H6 |
| link.attach.enabled | bool | false | - | H7 |
| link.attach.direction | enum(in\|out\|both) | both | - | H7 |
| link.attach.max_mb | int | file-limits value | 1 to file-limits max | H7 |
| link.edi.template | str | none | a template id | H1 |
| link.provenance.enabled | bool | false | - | 17 |
| link.transforms.enabled | bool | false | - | 20 |
| link.transforms.allowed_ops | list | constant,format,concat | subset | 20 |
| link.silence_window | str | none | cron-like window | 37, automation |

### Per source / destination / identity
| Setting | Type | Default | Range | Used by |
|---|---|---|---|---|
| source.match_mode | enum(create\|update\|upsert) | create | - | 16 |
| source.external_ref_required | bool | false | - | 16 |
| source.batch.enabled | bool | false | - | 15 |
| source.ops_allowed | list | create | subset of create,update,upsert,deactivate | H8 |
| source.dry_run | bool | true | - | 22, 36 |
| source.daily_cap | int | 200 | 1-5000 | 22, 39 |
| source.rate_per_min | int | 60 | 1-600 | 22, 39 |
| source.ip_allowlist | list | empty (any) | 0-50 entries | 22, 30 |
| destination.payload_mode | enum(thin\|full) | thin | - | 23 |
| destination.full_fields | list | empty | register fields | 23 |
| destination.ordering_sequential | bool | false | - | 11 |
| destination.mask | list | empty | field names | 32 |
| destination.mask_mode | enum(drop\|hash) | drop | - | 32 |
| destination.rate_per_min | int | 60 | 1-600 | 39 |
| destination.event_kinds | list | existing set | catalogue | 24, G9 |
| identity.prefixes | list | empty | write prefixes | 28 |
| identity.expires_at | date | now + identities.expiry_days | - | 28 |
| identity.ip_allowlist | list | empty (any) | 0-50 entries | 30 |

### Per register / field / link-of-registers
| Setting | Type | Default | Range | Used by |
|---|---|---|---|---|
| register.conflict_policy | enum(erp_wins\|system_wins\|newest_wins\|queue) | queue | - | 18 |
| register.delta.enabled | bool | false | - | 13 |
| register.tombstones.enabled | bool | false | - | 14 |
| register.tombstone_days | int | 90 | 7-730 | 14 |
| field.owner | enum(this_system\|erp\|shared) | this_system | - | 21 |
| field.owner_warn_on_edit | bool | true | - | 21 |
| field.value_map (per link) | table | empty | from value to value | 19, H5 |
| links.erp_entity | str | null | - | G1, G6 |
| links.erp_relation | str | null | - | G1, G6 |
| links.direction | enum(in\|out\|both) | both | - | G6 |
| links.type | enum(one_many\|many_one\|parent_child) | null | - | G3 |
| links.cascade_policy | enum(block\|orphan\|propose) | propose | - | G4 |
| links.integrity_mode | enum(report\|refuse) | report | - | G7 |
| links.resolve_external | bool | false | - | G5 |
| odata.datasets | list | empty | dataset keys | 2 |

## Test plan
- Unit: mapping validation, value maps, transformations, provenance writes, ownership enforcement, conflict policies, retry-policy arithmetic, OData exposure, external_ref matching, link resolution by external_ref, integrity modes.
- API integration: receiver end to end (signing, replay, idempotency, batch, dry run, upsert), outbound full payload, dead-letter re-queue, delta cursors, tombstones, rollback of a run, reconciliation output, identities auth, masking.
- Web: every screen renders empty/off states; the tab in settings search; EN/AR parity tests; conflict queue flow; health screen from journal fixtures; templates apply.
- Concurrency: If-Match on every editor; two links touching one register; sequential-mode ordering.
- Security: identities cannot exceed their prefixes; IP allowlists; secrets never re-shown; masking verified in payload tests; RLS checks for identities.

## The 2-PR plan (owner decision 2026-12-09; replaces the earlier 3-phase plan)
Two PRs, separate from all other work; everything off by default, activation is the only step. Migration block reserved: 9569 through 9580, used in order.
- **PR-A, backend + this spec**: migrations (tables, doors, jobs, outbox, settings seeds, the admin.integrations key), the engine side of all 61 items (receiver upgrades, outbound full payload and masking, automation jobs, delta/tombstones/batch, conflict engine, reconciliation, rollback, EDI template engine, attachment channel, identities auth, subscription API), contract and Versions entries, schema regen, API and unit tests. One commit per area.
- **PR-B, the UI** (stacked on A, merges after): the Integration menu with its 8 screens, the Settings tab with its sections, the mapping editor, the graph view, every settings grid of the Settings matrix, EN/AR, per-screen tests.
Scope lines (cannot fit in 2, unchanged): certified per-ERP template packs ship later as data; inbound mTLS termination is edge configuration (A ships storage, association, expiry alerts); SOAP stays middleware-only; EDI ships engine plus data-defined templates; exactly-once beyond the idempotency window is not promised (at-least-once plus idempotent apply).

## Isolation
The build is one removable stack per phase: a module folder under `apps/api/src/integrations`, its migrations, and the tab's screens under `apps/web/src/pages/settings/integration`. Existing services (inbound, outbound, tokens, BI feed, links) gain additive columns and doors only; when every switch is off their behavior is byte-identical to today.
