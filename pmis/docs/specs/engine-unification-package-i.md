# Engine unification — package I (register/grid/formula, relations, workflow dependencies, documents/e-sign)

Status: build carrier, 2026-12-12. Contracts 0.15.10460 and 0.15.9936
(migration 9936, mirror `db/sql/9936_pmo_project_save_guard_settings_registry.sql`:
the PMO settings keys declared in the central registry and the project-save
programme guard made dynamic).
Architecture rule: one engine per concern, upper layers read/write through
the engine beneath them; whatever can be unified is unified.

## 1. Register grid — one write door
- Server: #3998 `POST /registers/:key/records/bulk-patch` (one transaction,
  one `bulk_action_id`, all-or-nothing/partial, idempotent replay, per-cell
  audit, org setting `registers.bulk_patch_max_cells`, default/ceiling 5000).
- Client: #3938 paste/fill consume that door (`writeCells` bulk transport,
  `useWriteCells` wires `bulkPatchRegister`, mode partial, undo = one inverse
  bulk call). Merge order: #3998 before/with #3938.
- Totals: ONE carrier #4019 (server totals endpoint carried from #4012,
  selection status bar, export totals block, PMO headline; five functions
  count/sum/avg/min/max, permission-filtered by module view + region,
  latest version, shared list filter). #4012 closed as carried.
- Formula: ONE language, two widths. #3995 register computed columns are
  the numeric subset; #3993 report calculated fields (package E, not edited
  here) are the wider surface. Shared semantics pinned in `columnFormula`
  (null propagates, division by zero null, same round), with
  `toReportFormulaText` / `parseReportFormulaSubset` round-trip and refusal
  of report-only widenings. Handoff to package E: consume the subset.

## 2. Relations — one catalogue, permission-filtered read door
- Data: the `register_links` table only (FKs to `register_definitions`,
  PK (register_key, field_code), enforce/same_site/label_fields; the
  entry-time trigger and orphan report of D60 stay the writers/checks).
  No second catalogue in settings or code.
- Read door: `GET /engines/catalogue` lists a link only when the caller
  holds `view` on both registers' modules. The Settings editor door over
  the same table stays the admin editing surface. Entity related records
  (`GET /entities/:kind/:id/related`) remain the per-record read, already
  group/region filtered. Search/pickers keep `register_link_options`
  (caller-visible targets only).

## 3. Workflow / dependency — one graph engine
- `src/engines/graph.ts` + `POST /engines/graph/validate`: FS/SS/FF/SF +
  lag, cycle as closed path, topological order, critical path, bounded
  impact (depth ≤ 50), limits 500 nodes / 2000 edges, shape errors named.
  The critical path is the binding chain of the typed-edge CPM schedule
  (`scheduleGraph`: FS `ES(to)≥EF(from)+lag`, SS `ES(to)≥ES(from)+lag`,
  FF `EF(to)≥EF(from)+lag`, SF `EF(to)≥ES(from)+lag`; forward/backward
  pass, total/free float, deadline and not-before floors).
- Web consumer: `apps/web/src/lib/cpm.ts` is an adapter over this engine
  (Gantt stage float, `stageFloats` in `lib/gantt.ts`); it maps tasks to
  nodes/FS edges and schedule rows back, and holds no second CPM/topology
  algorithm. The Gantt slip-driver chain (`criticalPath(rows)`) is display
  attribution over dated stages, not a schedule computation.
- Consumers/handoffs: workflow register steps #3758 (placement links),
  WBS scheduling #3873 (CPM/levelling stay its domain layer over this
  graph), cross-project dependencies #3915 (package D owns it; adopt this
  vocabulary/algorithm, do not fork a fourth cycle check). Callers filter
  nodes by their own rights before analysis; the engine stores nothing.

## 4. Documents / e-sign — one slot world, one envelope engine
- Slots: `document_slots`, exactly one owner (task, register record, daily
  plan row, status update, party — #2082), party slots global, workflow
  level/point binding #3366, one current file group per slot.
- E-sign: FT-39 envelope engine with provider auth/test-send #3901;
  envelope states draft→sent→signed/declined/expired/voided (+failed→draft),
  forward only (`document-esign.ts`). What is signed is named by reference:
  `slot:<uuid>` (signed file = new version of the slot's file group) or
  `record:<register>:<uuid>`; legacy free text is classified, never treated
  as a slot. Controlled documents in #3915 are package D's handoff: bind
  them to slots + this envelope engine, no second document store.
- Settings/permissions/audit/search: no new table, grant, role, setting or
  permission key in this carrier; e-sign stays off by default behind its
  existing setting, document reads keep module/region rights, envelope and
  slot writes keep their existing audit doors.

## 6. Orchestration registry — one list gathers every engine
- Driving already exists and is not duplicated: #3471 automation flows
  (`automation_emit_event` intake for PMO/engine/record events, daily
  pending scan, `automation.orchestration` master + per-action +
  event_intake switches ALL OFF, rules OFF, preview/dry-run, fire log,
  claim-release retry, escalate action, audited settings), main
  `job_registry` + `jobEnabled` (admin switch per loop with reason/audit,
  run history in `job_runs`), #3916 PMO ticks (six, OFF, journalled,
  gated by job code `pmo_ticks`), #4026 state/time ticks.
- The missing piece was the registry OF the engines: `orchestration.ts`
  lists every engine with layer (PMIS/PMO/both), triggers, links to other
  engines, its complete-settings door (admin chooses/activates/adds data,
  no coding), the `job_registry` codes gating its scheduled passes, and
  its carrier. `GET /engines/catalogue` carries it as `orchestration`
  ONLY for a caller holding `view` on `admin.settings`, joined live with
  `job_registry`/`job_runs` health (ok/off/partial/error/event_driven/
  not_registered), the `automation.orchestration` settings value, and
  whether the flows/ticks tables are present yet (merge-order safe).
- No table, no second store, nothing activated here: per-engine
  enable/disable stays in each settings door + `job_registry`; schedules
  stay cadence + per-flow schedule; retry/escalation/dry-run/run history
  stay in the flows/ticks/job doors named in `driving`. Flow/tick counts
  stay behind their own admin doors (RLS) — the registry links, it does
  not bypass. Remaining: emitters wired per engine at consumer merge,
  duplicate automation carriers (#3405/#3169/#3175) killed at merge order
  in favour of #3471.
- Engine count is frozen at 38 (`EXPECTED_ENGINE_COUNT`; `registryErrors` fails on drift — a new
  engine replaces or merges, never silently grows the list), and `driving.outbox` names the #3471
  transactional outbox with canonical cross-layer dedupe (P4).
- Admin screen over this read door: Settings > Alerts > Orchestration
  (`Orchestration.tsx` + `api/enginesCatalogue.ts`) lists every engine with layer,
  triggers, links, settings door, scheduler codes and live health, links
  the driving doors (event intake, flows, scheduler run history, PMO
  ticks, state/time ticks) and each engine's existing settings door, and
  shows reconciling counts (layers and health sum to the engine count).
  Gated on `view` on `admin.settings` (the server omits the section
  without it; the screen mirrors the gate), ar/en, real-API pass-through
  for `GET /engines/catalogue`. Read-only: no activation control on the
  screen — activation stays in each engine's own full settings (OFF
  defaults, admin only chooses/activates/adds data) and `job_registry`.

## 5. Verification
Pure engine tests (`engines-graph.test.ts`, incl. orchestration registry integrity + health), formula parity tests (#3995),
bulk-door client tests (#3938), server totals API test (#4019). CI + audit
on exact heads gate merging; this package does not merge or reorder the
queue.
