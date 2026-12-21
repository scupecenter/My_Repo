# Project Life Cycle transition event contract (PLC-079/080/082/083/086/101)

Status: first proof slice. Carrier #3916, consuming the merged orchestration
intake of #3471 (migration 4297). No new PR, no new queue, no new dedupe
store, and no write outside the system in the first release.

## The one confirmed event

A Project Life Cycle stage transition is saved first, with its one decision
record. In the **same database transaction** as that save, the caller emits
exactly one event through the existing door:

```text
automation_emit_event('pmo', 'plc_stage_transitioned', subject, occurrence_key)
```

The transactional outbox row therefore exists if and only if the transition
commit exists: a rolled-back transition emits nothing, and a committed
transition can never lose its event. The envelope builder is
`sham/apps/api/src/pmo-path/plc-event-contract.ts`
(`buildPlcTransitionEvent`); it is pure and writes nothing by itself.

Subject (all required): `project_id`, `lifecycle_version` (the frozen
life-cycle version of the project copy), `decision_id`, `from_stage`,
`to_stage`, `actor_id`, `reason`, `occurred_at`, explicit `recipient_ids`,
`correlation_id`, `causation_id`, and the canonical `occurrence_key`:

```text
plc:{project_id}:v{lifecycle_version}:{decision_id}:stage_transitioned
```

## Guarantees

- **One decision, one notification, one audit row.** The occurrence key is
  deterministic, the outbox dedupe key is unique on it, and each flow claims
  one fire per occurrence. A redelivery of the same saved transition returns
  `duplicate` and adds no decision, no notification and no audit row.
- **Consumer failure is not transition failure.** A failing flow releases its
  fire claim, the outbox row stays `pending` with attempts, last error and
  backoff, and the daily automation job drains it later. The transition is
  never reverted and the decision is never lost; recovery delivers once.
- **Simulation writes nothing** (PLC-101). `simulatePlcTransitionEvent`
  reports the flows that would match and the explicit recipients that would
  be notified. It creates no outbox row, fire claim, notification or audit
  row, and external actions are reported, never performed.
- **Compensation never deletes** (PLC-083). Compensation is a new authorised
  decision referencing the original (`buildPlcCompensation`); there is no
  delete or rewrite path for a decision record in this contract.
- **Low-risk only** (PLC-086). This slice carries low-risk stage transitions.
  Gate approval, project activation, commitment and safety decisions are
  refused by the builder and stay on their own governed paths.
- **Off by default.** Delivery still requires the existing
  `automation.orchestration` master, event-intake and outbox switches
  (System Admin, reason, audited). While intake is off the emit is a no-op,
  so the core transition save must not treat a disabled intake as delivery;
  enabling intake and outbox is part of the PLC activation settings, not a
  silent default.

## Surfaces, notifications and reports

- The surface entry already exists: the `/pmo` navigation entry on main.
  No command-palette change (#895) is needed for this slice; #895 stays
  conditional on a proven absence of an entry point.
- Notifications ride the existing in-app `alert_rule` kind through
  `notify_emit`, one per explicit recipient. The notification options matrix
  (#3889) is therefore **not** required to complete this proof; a dedicated
  PLC notification type, if later approved, is a #3889 contract update.
- Reports (#4015) are likewise separate from the core proof: a PLC stage
  report definition belongs in the Report Center once the core life-cycle
  tables exist, with the definition kept separate from its result and from
  generate/view permission.

## Proof

`sham/apps/api/test/plc-event-contract.test.ts` proves, against the real
intake: deterministic occurrence key, refusal of the four high-risk kinds,
dry-run simulation, compensation shape, one notification and one audit row
with redelivery duplicating nothing, and consumer failure leaving the saved
transition and decision intact until one drain delivers exactly once.

Conditional on the PLC core slice: the core transition save must call this
builder and emit inside its own transaction, and the automation catalogue's
engine-source list already covers `pmo`, so no catalogue change is needed.
