# ERP linkage (the Integrations section)

Status: approved for build, in phases (see "Phases"). Every capability is SWITCHED OFF by default. When a System Admin activates a link, it works end to end with nothing missing except the activation itself, against any ERP.

## What it is
One standalone tab in Administration > Settings named **Integrations**: the complete place to connect the system to any ERP, in both directions, with master-data ownership, stable external identifiers, two-way field and value mapping, conflict rules, retries, a sync journal, scheduling, reconciliation, health and rollback. It reuses the machinery that already works: the inbound receiver (migration 4084), the outbound webhook service (0612), personal API tokens (0890) and the BI feed (1701), master import and export, register links (0409/0410/0713), link fills (0772), link triggers (0629), the entity-related reader, alert rules, the settings hub (search, change log, bundle) and region RLS.

Non-goals: no ERP-specific code in core (per-ERP shape lives in connector templates, which are data); no SOAP adapter in core (middleware); no change to any behavior while every switch is off.

## The tab and its screens
New tab `integrations` in `Settings.tsx`, all sections adminOnly. Sections: **Links** (the list of ERP links, each with a status), **Link editor** (one link: channel, mapping, ownership, policies, schedule), **Identities**, **Ownership**, **Conflicts**, **Journal**, **Dead letter**, **Runs**, **Reconciliation**, **Health**, **Templates**. Existing screens stay where they are and are linked (alerts > outbound, security > tokens, data > imports/export/schedules/bi, identity); nothing moves in this build.

A **link** is the unit of activation: one row joining a channel (REST receiver, webhook, file, email), one or more registers, mappings, policies and a schedule. A new link is created in test mode with every switch off.

## Permissions
- Gate today: `admin.settings` (System Admin), as for the existing integration admin doors.
- Proposed (Phase 3, reported separately before build): one new key `integrations.admin` so ERP operation can be delegated without full settings admin; delegation uses the existing delegate-of mechanism. Until that gate clears, every door keeps `admin.settings`.
- Integration identities (service accounts) are scoped, expiring, IP-restricted machine identities; they never widen the permission catalogue and hold no module rights of their own beyond the write prefixes named on them.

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
32. Data masking: per-destination mask list (drop or hash named fields) applied in the payload builder. Default off.
33. Audit export: audit as a destination kind (signed webhook or file channel). Default off. Reuse outbound destinations and the system log.

### F. Operations
34. Reconciliation: per link, counts and checksums per register per period, mismatch list, export. Default off. Reuse data-quality queries and export parts.
35. Rollback: a run applies as one batch; rollback reverses its created drafts and supersedes its updates through the version chain. Default off (a button on the run). Reuse version chains and the draft intake.
36. Test mode: per-link flag unifying dry run (validate and log, never apply). Default ON for new links. Reuse the dry-run path end to end.
37. Health alerting: built-in rules (dead-letter count, failure rate, no-success-since) raising the existing alert channels. Default off. Reuse alert rules.
38. Health dashboard: the Health screen (per-link status, last success, lag, failure counts). Read-only, visible with the tab. Reuse the journal tables.
39. Rate limits: per-source per-minute and daily caps exist; the same fields come to identities and destinations. Reuse the limiter service.
40. Correlation IDs: inbound posts may carry a correlation id; it is stamped on outbound payloads and journal rows. Reuse the request-id middleware.
41. Connector templates: the Templates screen: per known ERP shape a preset of field maps, value maps, event selections and channel settings, applied when creating a link; templates are data rows, not code. Default: none.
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

## Test plan
- Unit: mapping validation, value maps, transformations, provenance writes, ownership enforcement, conflict policies, retry-policy arithmetic, OData exposure, external_ref matching, link resolution by external_ref, integrity modes.
- API integration: receiver end to end (signing, replay, idempotency, batch, dry run, upsert), outbound full payload, dead-letter re-queue, delta cursors, tombstones, rollback of a run, reconciliation output, identities auth, masking.
- Web: every screen renders empty/off states; the tab in settings search; EN/AR parity tests; conflict queue flow; health screen from journal fixtures; templates apply.
- Concurrency: If-Match on every editor; two links touching one register; sequential-mode ordering.
- Security: identities cannot exceed their prefixes; IP allowlists; secrets never re-shown; masking verified in payload tests; RLS checks for identities.

## Phases (each phase is complete, separate branches and PRs)
1. External IDs + ownership + inbound sources UI + mapping editor + link-aware resolution (items 16, 21, 22, 25, G5-G7).
2. Outbound full payload, conflicts + queue, value maps, transformations, test mode, retry policy (18-20, 23, 36, 9).
3. Identities + permission key (design reported first), journal, dead letter, runs/scheduling, delta/tombstones/batch, reconciliation, health + alerting, masking, connector templates, rollback (28, 26, 10, 27, 13-15, 34, 37, 38, 32, 41, 35).

## Isolation
The build is one removable stack per phase: a module folder under `apps/api/src/integrations`, its migrations, and the tab's screens under `apps/web/src/pages/settings/integrations`. Existing services (inbound, outbound, tokens, BI feed, links) gain additive columns and doors only; when every switch is off their behavior is byte-identical to today.
