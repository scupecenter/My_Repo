import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { refOptions, usePmoRefs } from "@/api/pmoFeatureBoards";
import { usePmoCoreAction } from "@/api/pmoCore";
import { useControlTower, usePredictive, usePredictiveSettings, usePredictiveSettingsSave, useTowerAct } from "@/api/pmoPredictive";
/** Predictive warning, explainable health and control tower (11721). Off by default. */
export function PmoPredictivePanel() {
  const { t } = useTranslation();
  const settings = usePredictiveSettings(); const save = usePredictiveSettingsSave(); const act = useTowerAct();
  const refs = usePmoRefs(); const coreAct = usePmoCoreAction();
  const [exc, setExc] = useState({ subject_key: "", title_en: "", owner: "", severity: "medium", project_id: "" });
  const on = settings.data?.settings?.enabled === true;
  const predictive = usePredictive(on); const tower = useControlTower(on);
  if (!settings.data) return null;
  const s = settings.data.settings;
  const num = (name: string, label: string, value: number) => (
    <label className="block text-sm">{label}<input type="number" name={name} defaultValue={value} step="any" className="input mt-1 block w-full" data-testid={`pmo-pred-${name}`} /></label>);
  return (
    <section className="card space-y-4 p-4" data-testid="pmo-predictive-panel">
      <div><h2 className="font-bold">{t("pmoPredictive.title")}</h2><p className="text-sm text-mute">{t("pmoPredictive.note")}</p></div>
      <form className="grid gap-3 sm:grid-cols-3" data-testid="pmo-predictive-settings"
        onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget);
          const v = Object.fromEntries([...fd.entries()].map(([k, val]) => [k, String(val)]));
          save.mutate({ version: settings.data!.version, body: { reason: v.reason, enabled: "enabled" in v,
            forecast_weeks: Math.trunc(Number(v.forecast_weeks)), warn_slope_pct: Number(v.warn_slope_pct), critical_slope_pct: Number(v.critical_slope_pct),
            health_weights: { spi: Number(v.w_spi), cpi: Number(v.w_cpi ?? 0), risk_exposure: Number(v.w_risk), overdue_responses: Number(v.w_overdue), exceptions: Number(v.w_exceptions), freshness: Number(v.w_freshness) },
            control_tower: { ack_sla_hours: Number(v.ack_sla_hours), escalation_sla_hours: Number(v.escalation_sla_hours),
              max_escalation_level: Math.trunc(Number(v.max_escalation_level)), notify_channels: ["in_app", "email", "sms", "whatsapp"].filter((c) => `channel_${c}` in v) } } }); }}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="enabled" defaultChecked={s.enabled} data-testid="pmo-pred-enabled" />{t("pmoPredictive.enabled")}</label>
        {num("forecast_weeks", t("pmoPredictive.forecast_weeks"), s.forecast_weeks)}
        {num("warn_slope_pct", t("pmoPredictive.warn_slope"), s.warn_slope_pct)}
        {num("critical_slope_pct", t("pmoPredictive.critical_slope"), s.critical_slope_pct)}
        {num("w_spi", t("pmoPredictive.weight_spi"), s.health_weights?.spi ?? 30)}
        {num("w_cpi", t("pmoCore.weight_cpi"), (s.health_weights as { cpi?: number } | undefined)?.cpi ?? 0)}
        {num("w_risk", t("pmoPredictive.weight_risk"), s.health_weights?.risk_exposure ?? 25)}
        {num("w_overdue", t("pmoPredictive.weight_overdue"), s.health_weights?.overdue_responses ?? 20)}
        {num("w_exceptions", t("pmoPredictive.weight_exceptions"), s.health_weights?.exceptions ?? 15)}
        {num("w_freshness", t("pmoPredictive.weight_freshness"), s.health_weights?.freshness ?? 10)}
        {num("ack_sla_hours", t("pmoPredictive.ack_sla"), s.control_tower?.ack_sla_hours ?? 24)}
        {num("escalation_sla_hours", t("pmoPredictive.escalation_sla"), s.control_tower?.escalation_sla_hours ?? 72)}
        {num("max_escalation_level", t("pmoPredictive.max_escalation"), s.control_tower?.max_escalation_level ?? 3)}
        <fieldset className="text-sm"><legend>{t("pmoCore.notify_channels")}</legend>
          {["in_app", "email", "sms", "whatsapp"].map((c) => (
            <label key={c} className="me-3 inline-flex items-center gap-1">
              <input type="checkbox" name={`channel_${c}`}
                defaultChecked={(s.control_tower?.notify_channels ?? ["in_app", "email"]).includes(c as never)} />{c}
            </label>))}
        </fieldset>
        <label className="block text-sm">{t("pmoPredictive.reason")}<input name="reason" required minLength={3} className="input mt-1 block w-full" data-testid="pmo-pred-reason" /></label>
        <button type="submit" className="btn btn-accent self-end" data-testid="pmo-pred-save" disabled={save.isPending}>{t("pmoPredictive.save")}</button>
      </form>
      {on && predictive.data && (
        <div className="border-t border-line pt-3 text-sm" data-testid="pmo-predictive-health">
          <p>{t("pmoPredictive.warning")}: {predictive.data.forecast.warning} · {t("pmoPredictive.health")}: {predictive.data.health.index ?? "—"} ({predictive.data.health.band})</p>
          <ul className="mt-1 space-y-1">{predictive.data.health.components.map((c) => (
            <li key={c.key}>{c.key}: {c.score ?? "—"} × {c.weight} — {c.basis}</li>))}</ul>
        </div>)}
      {on && tower.data && (
        <div className="border-t border-line pt-3" data-testid="pmo-control-tower">
          <h3 className="mb-2 text-sm font-semibold">{t("pmoPredictive.control_tower")} · {t("pmoPredictive.sla_breaches")}: {tower.data.sla_breaches}</h3>
          <ul className="space-y-2 text-sm">{tower.data.items.map((e) => (
            <li key={e.id}>{e.title_en} · {e.owner ?? t("pmoPredictive.unowned")} · {e.status} · L{e.escalation_level}
              {e.sla.ack_breached || e.sla.sla_breached ? ` · ${t("pmoPredictive.sla_breached")}` : ""}
              {e.project_id && <Link className="ms-2 text-accent hover:underline"
                to={`/pmo/projects/${e.project_id}`}>{t("pmoCore.source_record")}</Link>}
              {e.status !== "resolved" && (<span className="ms-2 inline-flex gap-1">
                {e.status === "open" && <button type="button" className="btn" data-testid={`pmo-tower-ack-${e.id}`} onClick={() => act.mutate({ id: e.id, action: "acknowledge" })}>{t("pmoPredictive.acknowledge")}</button>}
                <button type="button" className="btn" data-testid={`pmo-tower-escalate-${e.id}`} onClick={() => act.mutate({ id: e.id, action: "escalate" })}>{t("pmoPredictive.escalate")}</button>
                <button type="button" className="btn" data-testid={`pmo-tower-resolve-${e.id}`} onClick={() => act.mutate({ id: e.id, action: "resolve" })}>{t("pmoPredictive.resolve")}</button>
              </span>)}</li>))}</ul>
        </div>)}
    </section>
  );
}
