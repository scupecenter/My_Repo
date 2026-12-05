# U-17 Snags onto the register engine, first slice (migration 4816)

Today snags have their own tables (snags, snag_photos, snag_types, snag_severities, snag_level_voters), 8 routes, own screens and their own approval path.

This slice, additive and read-only to the live flow:
- list catalogue `SnagSeverity`, copied from `snag_severities` (severities as a list catalogue).
- `snag_register_blueprint`: the fields the register `snags` will carry (module `quality`, 2 levels).
- `snag_register_parity()`: empty when the catalogue matches `snag_severities`; used by the test and by the later data move.

No new permission key, role or access widening. The snag tables, routes, screens and approval path are unchanged and stay the source of truth. There is deliberately no `register_definitions` row yet: a new register row creates Matrix cells and changes the register count the Matrix test pins, so it ships with the change that builds those cells and their grants.

## What remains
1. DONE in step 2 (migration 4821): the `snags` register row and its fields, switched off (enabled and is_active false), module `quality`, Matrix count test 32 to 33. Still: matrix cells and grants (existing `quality` rights only), switching it on.
2. Data migration of `snags` into `register_records` with a parity test (counts, status, severity, dates, ball in court).
3. Photos as photo slots (spec-photo-slots), snag_types as record types.
4. Approval through the level engine in place of snags/{id}/review and approve; `snag_level_voters` mapped to level actors.
5. Routes and screens switched over; the old tables retired in a later reviewed change.

## Step 3 (migration 4826): Matrix cells
The global cells of the row 'quality' are copied to the row 'snags' (same level, rule and assignees; per-region cells are not copied). The register is still off, so nothing uses them. snag_cells_parity() is the check. Same holders as the existing quality rights: no key, no role, no widening. Not built in this branch and why: the copy of the snags rows into register_records (it needs the snag state, level and voter mapping run against a real database, which this environment cannot do), photo slots, snag_types as record types, approval through the level engine, and the route and screen switch; the register stays switched off until they exist and a parity run is empty.

## Step 4 (migration 4827): data copy
snag_register_copy / snag_register_uncopy / snag_copy_parity. The migration copies nothing; the admin with the existing 'fields' right runs the copy when decided. Status map: open entry, fix_uploaded in_review, in_review in_approval (level 2), closed approved and current, cancelled voided. Parity is the gate before the register is switched on. Unverified here: the register_records triggers (024) against a copied row; the CI test runs the copy in a rolled-back transaction.

## Step 5 (migration 4838): snag types as record types, photo rules as slots
`snag_register_sync_types()` lists the active snag types (plus the plain `snag`) as the record types of the register `snags`; `snag_register_copy()` now writes the snag type code as the record type of a copied row; `snag_register_photo_slots` shows each type's required shots (or one `photo` slot carrying its minimum) with formats and size limit, the list the register photo field reads; `snag_type_parity()` is the check. Same `fields` admin right, register still off, snag_types still the source of truth. Still open after this step: the photo files themselves (snag_photos into the documents system) and the level-engine approval in place of snags/{id}/review and approve (snag_level_voters to level actors), then the route and screen switch.

## Step 6 (migration 4839): approval votes on the level engine
The level engine already has the all_members rule (register_level_voters, last vote completes the level), so the snag L2 vote maps to it without an engine change. `snag_register_copy_votes()` sets level_round and copies the level 2 votes of copied snags (same round, voters, voted_at); `snag_register_uncopy_votes()` undoes it; `snag_votes_parity()` is the gate. Same `fields` admin right, never run by the migration. The live path (`qc_transition_snag`, `snag_level_voters`) is unchanged and stays the source of truth until the route switch. Unverified here (no DB): the register_records triggers (024) against the level_round update; the CI test runs it in a rolled-back transaction. Still open: photo files into the documents system, the route and screen switch to the register approval calls.

## Step 7 (migration 4840): photo files
The photo files stay in `snag_photos` and the register reads them through the view `snag_register_photo_files` (record, slot, storage key, hash, state). Not copied into `document_files`: that table has no EXIF date, geofence result, capture stamp or reject mark, and its slots belong to site documents, so a copy would lose the evidence rules and the never-delete guard of snag photos. `snag_photos_parity()` lists photos of snags that are not copied and shot types outside the slots of the snag type. Unverified here (no DB): the view and check run in the CI test. Still open: the route and screen switch.

## Step 8 (migration 4841): approval through the one snag rule set
Decision: no back-sync and no second rule set. `snag_register_transition()` checks the record version, finds the snag of a copied record and calls `qc_transition_snag` (photo minimum, D230b exclusion, step-up, eligible voters, L2 votes, photo rejection, audit, notices), then refreshes the register mirror of that one snag. `RegistersService.transition` calls it for the key `snags`; a rejection may name `rejected_photos`. Snags stay the source of truth and PAC / FAC read the same status. Because both paths run the same function the snag screen keeps its routes and the generic register screen works when the register is switched on; the register stays off until the owner switches it on (enabled flag and Matrix cells). Unverified here (no DB): the register_records triggers (024) against the mirror update; the CI test covers the refusals only.

## Step 9 (migration 7113): the switch, off by default, gated by parity
`snag_register_ready()` lists the six parity gates of the move (severity catalogue, matrix cells, data copy, record types, votes, photo files) with their open-problem counts. `snag_register_switch(on, reason)` is the door of the switch: the same 'fields' admin right as the copy, a reason, audited (`snag_register_switch`, before/after); switching on refuses while any gate is open and names it, switching off is always allowed, switching to the current state is a no-op. The door ships off: the migration flips nothing, the register stays off until the owner runs the copy and the votes copy and switches it on; the snag tables stay the source of truth until the later reviewed retirement. No new key, role or widening.
