import { useState } from "react";
import { useTranslation } from "react-i18next";
import { OmConnectorIngest } from "./OmConnectorIngest";
import {
  useOmBoard, useOmDeleteNocEvent, useOmDeleteOncall, useOmDeletePermit,
  useOmDeletePmPlan, useOmDeletePtw, useOmDeleteRunbook, useOmDeleteTicket,
  useOmDeleteWindow, useOmEnergySummary, useOmFault, useOmNocEvent, useOmOncall,
  useOmOncallAck, useOmPermit, useOmPermitsBoard, useOmPmGenerate, useOmPmPlan,
  useOmAssets, useOmPtw, useOmRunbook, useOmSkill, useOmSlaSweep, useOmTelemetryDegradationSweep,
  useOmTelemetryReading, useOmTransition, useOmWindow,
} from "@/api/omOperations";
import { useRegions, useSites } from "@/api/sites";
import { PeoplePicker } from "@/components/PeoplePicker";
import { StandardTable } from "@/components/StandardTable";
import type { OmTicket } from "@/api/omOperations";
import type { UserPickerItem } from "@/api/types";

/**
 * O&M operations (REL-10): the full ticket life (fault, dispatch, pause,
 * resume, resolve, close, cancel, reopen) plus PM plans, alarms, on-call,
 * runbooks, skills, permits/PTW and windows in tabs. References are picked
 * (region, site, person), never typed as raw ids; every string is i18n and
 * API errors are shown. AI can_execute stays false.
 */
const TABS = ["tickets", "pm", "alarms", "oncall", "runbooks", "skills", "permits", "windows", "energy"] as const;
type Tab = (typeof TABS)[number];
const ACTIONS = ["respond", "dispatch", "pause", "resume", "resolve", "close", "cancel", "reopen"] as const;

export function OmOperations() {
  const { t } = useTranslation();
  const board = useOmBoard();
  const regions = useRegions();
  const [tab, setTab] = useState<Tab>("tickets");
  const [regionId, setRegionId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [assetId, setAssetId] = useState("");
  const assets = useOmAssets(siteId);
  const sites = useSites(
    { q: "", region_id: regionId, scenario: "", overall_status: "", stage_code: "" },
    !!regionId,
  );
  const fault = useOmFault();
  const transition = useOmTransition();
  const sweep = useOmSlaSweep();
  const generate = useOmPmGenerate();
  const ack = useOmOncallAck();
  const energy = useOmEnergySummary();
  const permits = useOmPermitsBoard();
  const degradation = useOmTelemetryDegradationSweep();
  const pmPlan = useOmPmPlan();
  const nocEvent = useOmNocEvent();
  const oncall = useOmOncall();
  const runbook = useOmRunbook();
  const skill = useOmSkill();
  const permit = useOmPermit();
  const ptw = useOmPtw();
  const windowMut = useOmWindow();
  const reading = useOmTelemetryReading();
  const deleteTicket = useOmDeleteTicket();
  const deletePmPlan = useOmDeletePmPlan();
  const deleteNoc = useOmDeleteNocEvent();
  const deleteOncall = useOmDeleteOncall();
  const deleteRunbook = useOmDeleteRunbook();
  const deletePermit = useOmDeletePermit();
  const deletePtw = useOmDeletePtw();
  const deleteWindow = useOmDeleteWindow();

  const [title, setTitle] = useState("");
  const [priority, setPriority] = useState("P2");
  const [workType, setWorkType] = useState("fault");
  const [assignee, setAssignee] = useState<UserPickerItem[]>([]);
  const [pauseReason, setPauseReason] = useState("waiting_parts");
  const [pauseNote, setPauseNote] = useState("");
  const [runbookAck, setRunbookAck] = useState(false);
  const [pmCode, setPmCode] = useState("");
  const [pmJob, setPmJob] = useState("");
  const [pmInterval, setPmInterval] = useState("90");
  const [pmFirstDue, setPmFirstDue] = useState("");
  const [alarmRef, setAlarmRef] = useState("");
  const [person, setPerson] = useState<UserPickerItem[]>([]);
  const [shiftRole, setShiftRole] = useState("noc");
  const [shiftStarts, setShiftStarts] = useState("");
  const [shiftEnds, setShiftEnds] = useState("");
  const [rbCode, setRbCode] = useState("");
  const [rbTitle, setRbTitle] = useState("");
  const [rbSteps, setRbSteps] = useState("");
  const [skillKind, setSkillKind] = useState("skill");
  const [skillCode, setSkillCode] = useState("");
  const [skillLevel, setSkillLevel] = useState("1");
  const [permitKind, setPermitKind] = useState("permit");
  const [permitValidTo, setPermitValidTo] = useState("");
  const [ptwLoto, setPtwLoto] = useState(false);
  const [breakGlassReason, setBreakGlassReason] = useState("");
  const [breakGlassApprover, setBreakGlassApprover] = useState<UserPickerItem[]>([]);
  const [ptwTicketId, setPtwTicketId] = useState("");
  const [windowStarts, setWindowStarts] = useState("");
  const [windowEnds, setWindowEnds] = useState("");
  const [windowFreeze, setWindowFreeze] = useState(false);
  const [metric, setMetric] = useState("battery_pct");
  const [metricValue, setMetricValue] = useState("");

  if (board.isLoading) return <p>{t("omops.loading")}</p>;
  if (board.isError || !board.data) return <p>{t("omops.unavailable")}</p>;
  const d = board.data;
  const siteItems = sites.data?.pages.flatMap((p) => p.items) ?? [];
  const anyError = [fault, transition, pmPlan, nocEvent, oncall, runbook, skill,
    permit, ptw, windowMut, reading].find((m) => m.isError);

  const regionSite = (
    <>
      <label>{t("omops.region")}
        <select value={regionId} onChange={(e) => { setRegionId(e.target.value); setSiteId(""); }}>
          <option value="">{t("omops.select")}</option>
          {(regions.data ?? []).map((r) => (
            <option key={r.id} value={r.id}>{r.name_en}</option>
          ))}
        </select>
      </label>
      <label>{t("omops.site")}
        <select value={siteId} onChange={(e) => setSiteId(e.target.value)}>
          <option value="">{t("omops.select")}</option>
          {siteItems.map((s) => {
            const row = s as unknown as { id: string; site_code?: string; name?: string };
            return (
              <option key={row.id} value={row.id}>
                {row.site_code ?? row.id}{row.name ? ` — ${row.name}` : ""}
              </option>
            );
          })}
        </select>
      </label>
    </>
  );

  return (
    <main>
      <h1>{t("omops.title")}</h1>
      {!d.enabled && <p>{t("omops.off")}</p>}
      {anyError && <p role="alert">{t("omops.error")}</p>}
      <div role="tablist" aria-label={t("omops.title")}>
        {TABS.map((key) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            onClick={() => setTab(key)}>
            {t(`omops.tab_${key}`)}
          </button>
        ))}
      </div>

      {tab === "tickets" && (
        <section aria-label={t("omops.tab_tickets")}>
          <h2>{t("omops.new_fault")}</h2>
          {regionSite}
          <label>{t("omops.asset")}
            <select value={assetId} onChange={(e) => setAssetId(e.target.value)} data-testid="om-fault-asset">
              <option value="">{t("omops.select")}</option>
              {(assets.data?.items ?? []).map((a) => (
                <option key={a.id} value={a.id}>{a.label}{a.asset_type ? ` — ${a.asset_type}` : ""}</option>
              ))}
            </select>
          </label>
          <label>{t("omops.fault_title")} <input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label>{t("omops.priority")}
            <select value={priority} onChange={(e) => setPriority(e.target.value)}>
              {["P1", "P2", "P3", "P4"].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <label>{t("omops.type")}
            <select value={workType} onChange={(e) => setWorkType(e.target.value)}>
              {["fault", "CM", "EM"].map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          <button type="button" disabled={!d.enabled || title.trim().length < 3 || !regionId}
            onClick={() => fault.mutate({
              title, region_id: Number(regionId), priority, work_type: workType,
              source_ref: `OM-${Date.now()}`, ...(siteId ? { site_id: siteId } : {}),
              ...(assetId ? { asset_id: assetId } : {}),
            })}>
            {t("omops.create_wo")}
          </button>
          <button type="button" disabled={!d.enabled} onClick={() => sweep.mutate()}>
            {t("omops.sweep")}
          </button>

          <h2>{t("omops.tickets")} ({d.tickets.length})</h2>
          <label>{t("omops.assignee")}
            <PeoplePicker value={assignee} onChange={setAssignee} single id="om-assignee" />
          </label>
          <label>{t("omops.pause_reason")}
            <select value={pauseReason} onChange={(e) => setPauseReason(e.target.value)}>
              {["waiting_parts", "waiting_access", "waiting_customer", "force_majeure"].map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </label>
          <label>{t("omops.pause_note")} <input value={pauseNote} onChange={(e) => setPauseNote(e.target.value)} /></label>
          <label>{t("omops.runbook_ack")}
            <input type="checkbox" checked={runbookAck} onChange={(e) => setRunbookAck(e.target.checked)} />
          </label>
          <StandardTable<OmTicket>
            screen="om-operations-tickets" testid="om-tickets-table"
            exportName="om-tickets" caption={t("omops.tickets")}
            rows={d.tickets} rowId={(ticket) => ticket.id}
            cols={[
              { id: "priority", label: t("omops.priority"), w: 70,
                cell: (ticket) => <strong>{ticket.priority}</strong>,
                text: (ticket) => ticket.priority },
              { id: "type", label: t("omops.type"), w: 80,
                cell: (ticket) => ticket.work_type, text: (ticket) => ticket.work_type },
              { id: "ref", label: t("omops.tickets"), w: 180,
                cell: (ticket) => ticket.source_ref, text: (ticket) => ticket.source_ref },
              { id: "status", label: t("omops.status"), w: 110,
                cell: (ticket) => ticket.status, text: (ticket) => ticket.status },
              { id: "sla", label: t("omops.response"), w: 320, multi: true,
                cell: (ticket) => (<>
                  {t("omops.response")} {ticket.sla.response_state} {t("omops.due")} {ticket.sla.response_due_at};{" "}
                  {t("omops.resolution")} {ticket.sla.resolution_state} {t("omops.due")} {ticket.sla.resolution_due_at};{" "}
                  {t("omops.paused")} {ticket.sla.paused_seconds}s
                </>),
                text: (ticket) => `${ticket.sla.response_state} ${ticket.sla.resolution_state}` },
              { id: "actions", label: t("omops.actions"), w: 420, action: true, multi: true,
                cell: (ticket) => (<>
                  {ACTIONS.map((action) => (
                    <button key={action} type="button"
                      disabled={action === "dispatch" && assignee.length === 0}
                      onClick={() => transition.mutate({
                        id: ticket.id,
                        body: {
                          action,
                          ...(action === "dispatch" ? {
                            assignee_user_id: assignee[0]?.id, runbook_acknowledged: runbookAck,
                          } : {}),
                          ...(action === "pause" ? { pause_reason: pauseReason, note: pauseNote } : {}),
                        },
                      })}>
                      {t(`omops.${action}`)}
                    </button>
                  ))}
                  <button type="button" onClick={() => deleteTicket.mutate(ticket.id)}>{t("omops.delete")}</button>
                </>),
                text: () => "" },
            ]}
          />
        </section>
      )}

      {tab === "pm" && (
        <section aria-label={t("omops.tab_pm")}>
          <h2>{t("omops.pm_plans")} ({d.pm_plans.length})</h2>
          {regionSite}
          <label>{t("omops.pm_code")} <input value={pmCode} onChange={(e) => setPmCode(e.target.value)} /></label>
          <label>{t("omops.job_title")} <input value={pmJob} onChange={(e) => setPmJob(e.target.value)} /></label>
          <label>{t("omops.interval_days")} <input inputMode="numeric" value={pmInterval} onChange={(e) => setPmInterval(e.target.value)} /></label>
          <label>{t("omops.first_due")} <input type="datetime-local" value={pmFirstDue} onChange={(e) => setPmFirstDue(e.target.value)} /></label>
          <button type="button" disabled={!regionId || !pmCode || pmJob.trim().length < 3 || !pmFirstDue}
            onClick={() => pmPlan.mutate({
              region_id: Number(regionId), code: pmCode, name_en: pmJob, job_title: pmJob,
              interval_days: Number(pmInterval), first_due_at: new Date(pmFirstDue).toISOString(),
              ...(siteId ? { site_id: siteId } : {}),
            })}>{t("omops.save_pm")}</button>
          <ul>
            {d.pm_plans.map((p) => (
              <li key={p.id}>
                {p.code} {p.job_title} — {p.interval_days}d, {p.first_due_at} → {p.next_due_at}
                <button type="button" disabled={!d.enabled || !p.active} onClick={() => generate.mutate(p.id)}>
                  {t("omops.generate")}
                </button>
                <button type="button" onClick={() => deletePmPlan.mutate(p.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "alarms" && (
        <section aria-label={t("omops.tab_alarms")}>
          <h2>{t("omops.noc")} ({d.noc_events.length})</h2>
          {regionSite}
          <label>{t("omops.alarm_ref")} <input value={alarmRef} onChange={(e) => setAlarmRef(e.target.value)} /></label>
          <button type="button" disabled={!regionId || !alarmRef}
            onClick={() => nocEvent.mutate({
              region_id: Number(regionId), source_ref: alarmRef, severity: "high",
              started_at: new Date().toISOString(), ...(siteId ? { site_id: siteId } : {}),
            })}>{t("omops.ingest_alarm")}</button>
          <ul>
            {d.noc_events.map((n) => (
              <li key={n.id}>{n.severity} {n.alarm_code ?? ""} {n.source_ref} {n.started_at}
                {n.restored_at ? ` → ${n.restored_at}` : ""}
                <button type="button" onClick={() => deleteNoc.mutate(n.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "oncall" && (
        <section aria-label={t("omops.tab_oncall")}>
          <h2>{t("omops.oncall")} ({d.oncall_shifts.length})</h2>
          {regionSite}
          <label>{t("omops.person")}
            <PeoplePicker value={person} onChange={setPerson} single id="om-oncall-person" />
          </label>
          <label>{t("omops.role")} <input value={shiftRole} onChange={(e) => setShiftRole(e.target.value)} /></label>
          <label>{t("omops.starts")} <input type="datetime-local" value={shiftStarts} onChange={(e) => setShiftStarts(e.target.value)} /></label>
          <label>{t("omops.ends")} <input type="datetime-local" value={shiftEnds} onChange={(e) => setShiftEnds(e.target.value)} /></label>
          <button type="button" disabled={!regionId || person.length === 0 || !shiftStarts || !shiftEnds}
            onClick={() => oncall.mutate({
              region_id: Number(regionId), source_ref: `ONCALL-${Date.now()}`,
              user_id: person[0]?.id, role: shiftRole,
              starts_at: new Date(shiftStarts).toISOString(),
              ends_at: new Date(shiftEnds).toISOString(),
              ...(siteId ? { site_id: siteId } : {}),
            })}>{t("omops.save_oncall")}</button>
          <ul>
            {d.oncall_shifts.map((s) => (
              <li key={s.id}>{s.role} {s.starts_at} → {s.ends_at}
                {!s.acknowledged_at && (
                  <button type="button" onClick={() => ack.mutate(s.id)}>{t("omops.ack")}</button>
                )}
                <button type="button" onClick={() => deleteOncall.mutate(s.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "runbooks" && (
        <section aria-label={t("omops.tab_runbooks")}>
          <h2>{t("omops.runbooks")} ({d.runbooks.length})</h2>
          {regionSite}
          <label>{t("omops.runbook_code")} <input value={rbCode} onChange={(e) => setRbCode(e.target.value)} /></label>
          <label>{t("omops.fault_title")} <input value={rbTitle} onChange={(e) => setRbTitle(e.target.value)} /></label>
          <label>{t("omops.runbook_steps")}
            <textarea value={rbSteps} onChange={(e) => setRbSteps(e.target.value)} />
          </label>
          <button type="button" disabled={!rbCode || rbTitle.trim().length < 1 || rbSteps.trim().length < 1}
            onClick={() => runbook.mutate({
              ...(regionId ? { region_id: Number(regionId) } : {}),
              code: rbCode, title_en: rbTitle,
              steps: rbSteps.split("\n").map((x) => x.trim()).filter(Boolean),
            })}>{t("omops.save_runbook")}</button>
          <ul>
            {d.runbooks.map((r) => (
              <li key={r.id}>{r.code} v{r.version} — {r.title_en}
                <button type="button" onClick={() => deleteRunbook.mutate(r.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "skills" && (
        <section aria-label={t("omops.tab_skills")}>
          <h2>{t("omops.skills")}</h2>
          {regionSite}
          <label>{t("omops.person")}
            <PeoplePicker value={person} onChange={setPerson} single id="om-skill-person" />
          </label>
          <label>{t("omops.skill_kind")}
            <select value={skillKind} onChange={(e) => setSkillKind(e.target.value)}>
              <option value="skill">skill</option><option value="safety">safety</option>
            </select>
          </label>
          <label>{t("omops.skill_code")} <input value={skillCode} onChange={(e) => setSkillCode(e.target.value)} /></label>
          <label>{t("omops.level")} <input inputMode="numeric" value={skillLevel} onChange={(e) => setSkillLevel(e.target.value)} /></label>
          <button type="button" disabled={!regionId || person.length === 0 || !skillCode}
            onClick={() => skill.mutate({
              region_id: Number(regionId), user_id: person[0]?.id, kind: skillKind,
              code: skillCode, level: Number(skillLevel),
            })}>{t("omops.save_skill")}</button>
          <ul>
            {(d.skills ?? []).map((s) => (
              <li key={s.id}>{s.kind} {s.code} — {t("omops.level")} {s.level}</li>
            ))}
          </ul>
        </section>
      )}

      {tab === "permits" && (
        <section aria-label={t("omops.tab_permits")}>
          <h2>{t("omops.permits")}</h2>
          {regionSite}
          <label>{t("omops.permit_kind")}
            <select value={permitKind} onChange={(e) => setPermitKind(e.target.value)}>
              <option value="permit">permit</option><option value="lease">lease</option>
            </select>
          </label>
          <label>{t("omops.valid_to")} <input type="date" value={permitValidTo} onChange={(e) => setPermitValidTo(e.target.value)} /></label>
          <button type="button" disabled={!regionId || !siteId}
            onClick={() => permit.mutate({
              region_id: Number(regionId), site_id: siteId, kind: permitKind,
              ...(permitValidTo ? { valid_to: permitValidTo } : {}),
            })}>{t("omops.save_permit")}</button>
          <label>{t("omops.loto")} <input type="checkbox" checked={ptwLoto} onChange={(e) => setPtwLoto(e.target.checked)} /></label>
          <label>{t("omops.ptw_work_order")}
            <select value={ptwTicketId} onChange={(e) => setPtwTicketId(e.target.value)}>
              <option value="">{t("omops.select")}</option>
              {d.tickets.filter((ticket) => ticket.work_order_record_id).map((ticket) => (
                <option key={ticket.id} value={ticket.work_order_record_id ?? ""}>
                  {ticket.priority} {ticket.source_ref} — {ticket.status}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={!regionId || !siteId}
            onClick={() => ptw.mutate({
              action: "request", region_id: Number(regionId), site_id: siteId,
              requires_loto: ptwLoto, energy_level: "high",
              ...(ptwTicketId ? { work_order_record_id: ptwTicketId } : {}),
            })}>{t("omops.request_ptw")}</button>
          <label>{t("omops.break_glass_reason")}
            <input value={breakGlassReason} onChange={(e) => setBreakGlassReason(e.target.value)} />
          </label>
          <label>{t("omops.break_glass_approver")}
            <PeoplePicker value={breakGlassApprover} onChange={setBreakGlassApprover} single id="om-break-glass-approver" />
          </label>
          <ul>
            {(permits.data?.obligations ?? []).map((o) => (
              <li key={o.id}>{o.kind}: {o.status}, {t("omops.valid_to")} {o.valid_to ?? "—"}
                <button type="button" onClick={() => deletePermit.mutate(o.id)}>{t("omops.delete")}</button>
              </li>
            ))}
            {(permits.data?.ptw ?? []).map((p) => (
              <li key={p.id}>PTW: {p.status}{p.requires_loto ? `, ${t("omops.loto")}` : ""}
                {p.gate && !p.gate.allowed ? ` — ${p.gate.reason ?? ""}` : ""}
                {(["approve", "start", "release_lock", "break_glass", "close"] as const).map((action) => (
                  <button key={action} type="button"
                    onClick={() => ptw.mutate({
                      id: p.id, action,
                      ...(action === "break_glass" ? { break_glass_reason: breakGlassReason, break_glass_approved_by: breakGlassApprover[0]?.id } : {}),
                    })}>
                    {t(`omops.ptw_${action === "release_lock" ? "release" : action}`)}
                  </button>
                ))}
                <button type="button" onClick={() => deletePtw.mutate(p.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "windows" && (
        <section aria-label={t("omops.tab_windows")}>
          <h2>{t("omops.windows")}</h2>
          {regionSite}
          <label>{t("omops.window_starts")} <input type="datetime-local" value={windowStarts} onChange={(e) => setWindowStarts(e.target.value)} /></label>
          <label>{t("omops.window_ends")} <input type="datetime-local" value={windowEnds} onChange={(e) => setWindowEnds(e.target.value)} /></label>
          <label>{t("omops.freeze")} <input type="checkbox" checked={windowFreeze} onChange={(e) => setWindowFreeze(e.target.checked)} /></label>
          <button type="button" disabled={!regionId || !windowStarts || !windowEnds}
            onClick={() => windowMut.mutate({
              region_id: Number(regionId), scope_kind: siteId ? "site" : "system",
              ...(siteId ? { site_id: siteId } : {}),
              starts_at: new Date(windowStarts).toISOString(),
              ends_at: new Date(windowEnds).toISOString(), freeze: windowFreeze,
            })}>{t("omops.save_window")}</button>
          <ul>
            {(permits.data?.windows ?? []).map((w) => (
              <li key={w.id}>{w.scope_kind}: {w.starts_at} → {w.ends_at}, {w.status}
                <button type="button" onClick={() => deleteWindow.mutate(w.id)}>{t("omops.delete")}</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {tab === "energy" && (
        <section aria-label={t("omops.tab_energy")}>
          <h2>{t("omops.energy")}</h2>
          {regionSite}
          <button type="button" onClick={() => degradation.mutate({})}>
            {t("omops.degradation")}
          </button>
          <label>{t("omops.metric")}
            <select value={metric} onChange={(e) => setMetric(e.target.value)}>
              {["battery_pct", "fuel_level_pct", "fuel_dispensed_litres", "energy_kwh"].map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label>{t("omops.value")} <input inputMode="decimal" value={metricValue} onChange={(e) => setMetricValue(e.target.value)} /></label>
          <button type="button" disabled={!regionId || !metricValue}
            onClick={() => reading.mutate({
              region_id: Number(regionId), dedupe_key: `manual:${metric}:${Date.now()}`,
              metric_code: metric, value: Number(metricValue),
              unit: metric.endsWith("_pct") ? "%" : metric === "energy_kwh" ? "kWh" : "L",
              source_type: "manual", recorded_at: new Date().toISOString(),
              ...(siteId ? { site_id: siteId } : {}),
            })}>{t("omops.record_reading")}</button>
          <ul>
            {(energy.data?.rows ?? []).map((r, i) => (
              <li key={i}>{r.fuel_litres ?? "—"} L, {r.energy_kwh ?? "—"} kWh,
                {" "}{r.specific_consumption_l_per_kwh ?? "—"} L/kWh ({r.readings})</li>
            ))}
          </ul>
          <OmConnectorIngest />
        </section>
      )}
    </main>
  );
}
