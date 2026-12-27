import { useState } from "react";
import { OmConnectorIngest } from "./OmConnectorIngest";
import {
  useOmBoard, useOmEnergySummary, useOmFault, useOmOncallAck, useOmPermitsBoard,
  useOmDecommissionRefresh, useOmPmGenerate, useOmSlaSweep,
  useOmTelemetryDegradationSweep, useOmTransition,
} from "@/api/omOperations";

/**
 * O&M operations board (999724, carrier 5/8): faults/PM/CM/EM tickets over
 * corrective_work_orders with SLA P1-P4 clocks, documented pauses, dispatch,
 * PM first dues, NOC/alarm evidence and on-call acknowledgement. The board
 * only shows the caller's custody scope; AI can_execute is false.
 */
export function OmOperations() {
  const board = useOmBoard();
  const fault = useOmFault();
  const transition = useOmTransition();
  const sweep = useOmSlaSweep();
  const generate = useOmPmGenerate();
  const ack = useOmOncallAck();
  const energy = useOmEnergySummary();
  const permits = useOmPermitsBoard();
  const degradation = useOmTelemetryDegradationSweep();
  const decommission = useOmDecommissionRefresh();
  const [assetId, setAssetId] = useState("");
  const [refreshReason, setRefreshReason] = useState("");
  const [title, setTitle] = useState("");
  const [regionId, setRegionId] = useState("");
  const [priority, setPriority] = useState("P2");
  const [workType, setWorkType] = useState("fault");

  if (board.isLoading) return <p>Loading O&M operations…</p>;
  if (board.isError || !board.data) return <p>O&M operations are not available for your scope.</p>;
  const d = board.data;

  return (
    <main>
      <h1>O&amp;M Operations</h1>
      {!d.enabled && <p>Switched off in Settings (om.operations). Enable it there to start dispatching.</p>}
      <section aria-label="New fault">
        <h2>New fault / CM / EM</h2>
        <label>Title <input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
        <label>Region <input inputMode="numeric" value={regionId} onChange={(e) => setRegionId(e.target.value)} /></label>
        <label>Priority
          <select value={priority} onChange={(e) => setPriority(e.target.value)}>
            {["P1", "P2", "P3", "P4"].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <label>Type
          <select value={workType} onChange={(e) => setWorkType(e.target.value)}>
            {["fault", "CM", "EM"].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        <button type="button" disabled={!d.enabled || title.trim().length < 3 || !regionId}
          onClick={() => fault.mutate({
            title, region_id: Number(regionId), priority, work_type: workType,
            source_ref: `OM-${Date.now()}`,
          })}>
          Create work order + ticket
        </button>
        <button type="button" disabled={!d.enabled} onClick={() => sweep.mutate()}>
          Run SLA breach sweep
        </button>
      </section>

      <section aria-label="Tickets">
        <h2>Tickets ({d.tickets.length})</h2>
        <ul>
          {d.tickets.map((t) => (
            <li key={t.id}>
              <strong>{t.priority}</strong> {t.work_type} {t.source_ref} — {t.status};
              response {t.sla.response_state} due {t.sla.response_due_at};
              resolution {t.sla.resolution_state} due {t.sla.resolution_due_at};
              paused {t.sla.paused_seconds}s
              <button type="button" onClick={() => transition.mutate({ id: t.id, body: { action: "respond" } })}>Respond</button>
              <button type="button" onClick={() => transition.mutate({ id: t.id, body: { action: "resolve" } })}>Resolve</button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="PM plans">
        <h2>PM plans ({d.pm_plans.length})</h2>
        <ul>
          {d.pm_plans.map((p) => (
            <li key={p.id}>
              {p.code} {p.job_title} — every {p.interval_days}d, first due {p.first_due_at}, next due {p.next_due_at}
              <button type="button" disabled={!d.enabled || !p.active} onClick={() => generate.mutate(p.id)}>
                Generate due work order
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="NOC events">
        <h2>NOC / alarm evidence ({d.noc_events.length})</h2>
        <ul>
          {d.noc_events.map((n) => (
            <li key={n.id}>{n.severity} {n.alarm_code ?? ""} {n.source_ref} from {n.started_at}
              {n.restored_at ? ` restored ${n.restored_at}` : " still open"}</li>
          ))}
        </ul>
      </section>

      <section aria-label="On call">
        <h2>On-call ({d.oncall_shifts.length})</h2>
        <ul>
          {d.oncall_shifts.map((s) => (
            <li key={s.id}>{s.role} {s.starts_at} → {s.ends_at}
              {s.acknowledged_at ? ` acknowledged ${s.acknowledged_at}` : " not acknowledged"}
              {!s.acknowledged_at && (
                <button type="button" onClick={() => ack.mutate(s.id)}>Acknowledge my shift</button>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Runbooks">
        <h2>Runbooks ({d.runbooks.length})</h2>
        <ul>{d.runbooks.map((r) => <li key={r.id}>{r.code} v{r.version} — {r.title_en}</li>)}</ul>
      </section>

      <section aria-label="Energy and fuel">
        <h2>Energy / fuel (OSS + telemetry)</h2>
        {energy.isLoading && <p>Loading energy summary…</p>}
        {energy.isError && <p>Energy summary is not available for your scope.</p>}
        <button type="button" onClick={() => degradation.mutate({})}>
          Run predictive degradation sweep (proposals only)
        </button>
        <ul>
          {(energy.data?.rows ?? []).map((r, i) => (
            <li key={i}>Site {r.site_id ?? "unmapped"}: fuel {r.fuel_litres ?? "—"} L,
              energy {r.energy_kwh ?? "—"} kWh, specific consumption{" "}
              {r.specific_consumption_l_per_kwh ?? "—"} L/kWh ({r.readings} readings)</li>
          ))}
        </ul>
      </section>

      <section aria-label="Permits PTW windows">
        <h2>Leases / permits, PTW-LOTO, maintenance windows</h2>
        {permits.isLoading && <p>Loading permits board…</p>}
        {permits.isError && <p>Permits board is not available for your scope.</p>}
        <p>Obligations: {(permits.data?.obligations ?? []).length} · PTW:{" "}
          {(permits.data?.ptw ?? []).length} · Windows: {(permits.data?.windows ?? []).length}</p>
        <ul>
          {(permits.data?.obligations ?? []).map((o) => (
            <li key={o.id}>{o.kind} site {o.site_id}: {o.status}, valid to {o.valid_to ?? "open"}
              {o.mandatory ? " (mandatory)" : ""}</li>
          ))}
          {(permits.data?.ptw ?? []).map((p) => (
            <li key={p.id}>PTW site {p.site_id}: {p.status}{p.requires_loto ? ", LOTO" : ""}</li>
          ))}
          {(permits.data?.windows ?? []).map((w) => (
            <li key={w.id}>Window {w.scope_kind}: {w.starts_at} → {w.ends_at}
              {w.freeze ? " (change freeze)" : ""}, {w.status}</li>
          ))}
        </ul>
      </section>
      <section aria-label="Decommission and refresh">
        <h2>Decommission / Refresh proposal</h2>
        <p>Proposal to Portfolio/Steering only; a person decides. Nothing is retired or created automatically.</p>
        <label>Asset ID <input value={assetId} onChange={(e) => setAssetId(e.target.value)} /></label>
        <label>Reason <input value={refreshReason} onChange={(e) => setRefreshReason(e.target.value)} /></label>
        <button type="button" disabled={!assetId || !regionId || refreshReason.trim().length < 10}
          onClick={() => decommission.mutate({
            region_id: Number(regionId), asset_id: assetId, kind: "refresh", reason: refreshReason,
          })}>
          Propose refresh
        </button>
        <button type="button" disabled={!assetId || !regionId || refreshReason.trim().length < 10}
          onClick={() => decommission.mutate({
            region_id: Number(regionId), asset_id: assetId, kind: "decommission", reason: refreshReason,
          })}>
          Propose decommission
        </button>
      </section>
      <OmConnectorIngest />
    </main>
  );
}
