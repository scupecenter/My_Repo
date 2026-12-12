# Engine unification — package I (register/grid/formula, relations, workflow dependencies, documents/e-sign)

Status: build carrier, 2026-12-12. Contract 0.15.10460, no migration.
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

## 5. Verification
Pure engine tests (`engines-graph.test.ts`), formula parity tests (#3995),
bulk-door client tests (#3938), server totals API test (#4019). CI + audit
on exact heads gate merging; this package does not merge or reorder the
queue.
