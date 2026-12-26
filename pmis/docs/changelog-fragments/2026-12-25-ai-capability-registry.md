# AI capability registry: explicit register enumeration, fail-closed gate at every Ask door

- Register review is enumerated explicitly, one entry per register: the
  16 registers of `docs/spec/registers-and-streams.md` sections
  3.1-3.16 (`rf_design`, `acquisition`, `procurement`, `contractors`,
  `gecol`, `hlc`, `permits_hse`, `warehouse`, `quality`,
  `change_control`, `readiness_handover`, `issues`, `risks`,
  `as_built`, `meetings`, `dismantle`), each as `<register_key>_review`,
  plus fleet/custody as two separate entries beside the 16
  (`car_dispatcher_review`, `financial_advances_review`, sections 3.20
  and 3.21) — 18 register entries, 26 registry entries in total across
  the steering, PMO, project, registers, mobile-connect and support
  layers. There is no generic `register_review` or combined
  `fleet_custody_review` fallback: an unlisted register key has no
  registered capability and is refused fail-closed.
- Every entry is proposal/draft only, internal roles only, with human
  or committee approval and `can_execute=false`. The gate
  (`capabilityRegistryRefusal`) refuses external parties (including an
  external role held beside an internal one), callers with no internal
  role, and any unregistered layer/capability pair.
- Production wiring: every Ask door (`POST /ask`, `POST /ai/ask`,
  `POST /connect/ask/questions`, and the Ask sub-doors) runs the same
  registry gate at entry, before queueing, clarification or any
  downstream read, using server-resolved roles from the database door,
  never roles from the request body. Connect always maps to
  `connect_ask`; other doors map by context, and a register surface
  without a `register_key` is refused fail-closed. A refused
  capability is 403 at every door. The AI feature and write paths
  (`runFeature`, `runWrite`) run the same gate for `project_draft`.
- A switched-off capability is refused at every Ask door for every
  enabled/enforced flag combination: capability writing must be
  switched on in Settings > AI > governance, and delegating to the
  plain capability check alone no longer lets a switched-off capability
  through when either flag is off.
- Dynamic custom registers have no static registry entry and stay
  closed by default. The general fail-closed policy
  (`capabilities.custom_registers`) opens one only when an admin
  activates it and names that exact register key; external and
  role-less callers are still refused, the derived entry stays
  proposal-only with `can_execute=false`, and static register keys or
  malformed keys never ride the custom policy. The settings save door
  admits the policy field but never opens it implicitly.
- Tests: `ai-capability-registry.test.ts` covers the 16+2 enumeration
  in spec order, uniqueness and `can_execute=false` on every entry,
  fail-closed refusals, context-to-capability mapping, production
  caller wiring, 403-at-every-door negatives, switched-off refusals
  and the custom-register policy; the AI unify acceptance and Ask
  contract tests run with the governance defaults the gate requires.
