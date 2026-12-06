# GECOL order warnings: affected-preview (SL-7 rollout)

Contract 0.15.3823, migration 3823 (mirror `db/sql/3823_gecol_order_impact.sql`). Stacks on #903 (0941, the affected-preview door). Draft; CI is the gate.

- The confirm step of Settings > Registers > GECOL order warnings now shows what the config about to be saved would change: how many GECOL records warn now, how many would warn, how many would start or stop warning, and up to 10 examples. It never blocks the save and stores nothing.
- `POST /settings/impact-preview` gains the key `gecol.order_warnings` with the same body the save takes ({enabled, chains, billing_after}). The right is the right of the save (System Admin or a settings delegate for every region), checked inside `preview_gecol_order_warnings` like 0941.
- The warning rule is not duplicated: `gecol_order_warnings_as(data, cfg)` is the rule of 0063 with the config passed in; `gecol_order_warnings(data)` delegates to it on the live config, so every existing caller keeps its exact behaviour.
- No table, no setting, no grant change (EXECUTE on the preview function to pmis_app, the 0941 convention). EN/AR, RTL. Web and API tests; nothing runs locally, CI is the gate.
