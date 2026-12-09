# TRG-PROP-1: the state watch of the link triggers

Source: the triggers review (2026-12-02, gap C.1, decision E.1). The link triggers (0628) already propose a value change when a linked target field drifts; they said nothing when the linked record itself was voided or cancelled. A source record left pointing at a void target is a broken chain nobody hears about.

## What ships

Additive and off per trigger (`link_triggers.watch_state`, default false). When a trigger has the watch on, the daily run adds a second loop:

- For every current approved source record of the trigger whose linked target's current version is voided, one proposal of kind `target_state` per source record (`ON CONFLICT (trigger_id, source_record) DO NOTHING`, so a second run adds none).
- The entry holders of the target row get one in-app notice, `A linked record was voided or cancelled`, pointing at Link proposals (same shape and dedupe as the value notice of 0628).

A state proposal is dismissed, never applied: a voided record takes no new version, so `link_trigger_proposal_close(..., 'applied', ...)` on a state proposal raises a structured error.

Propose and notify only. Nothing is written to a record, no grant, role or permission changes, nothing public.

## Surface

- `link_trigger_save` takes the eighth parameter `p_watch_state` (the old 7-argument signature is dropped, as with every prior save-signature change).
- `link_triggers_json` and `link_trigger_proposals_json` expose `watch_state` and `kind`; the Settings > Link triggers card gains a "Watch target state" checkbox per trigger (EN/AR, with a help line), saved with the usual reason.
- Contract bullet 0.15.4119; `LinkTriggerInput` and the trigger rows gain `watch_state`, `LinkProposal` gains `kind`.

## Out of scope

The on-approval draft opening (TRG-PROP-2), the task and calendar kinds (TRG-PROP-3/6), and the inbound triggers (TRG-PROP-7) are separate rows.
