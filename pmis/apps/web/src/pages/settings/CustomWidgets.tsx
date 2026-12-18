import { useState } from "react";
import { useTranslation } from "react-i18next";
import { nextCustomCode, useCustomWidgets, useSetCustomWidgets, type CustomWidget } from "@/api/customWidgets";
import { useRegisterDefs } from "@/api/registers";
import { useFilterFields, useSavedViews, type FilterTree } from "@/api/views";
import { FilterTreeEditor } from "@/components/FilterBuilder";
import { errText, FormDialog } from "@/components/FormDialog";
import { useToast } from "@/components/Toast";
import { kindOf, WIDGET_KINDS } from "./widgetLibrary";

const MEASURES = ["count", "share", "avg_days", "overdue_share"] as const;
const CHARTS = ["none", "bar", "donut", "list", "list", "map"] as const;

/** Settings, Dashboard, custom metric widgets (contract 0.15.594): the list, "Custom metric..." (add) and Remove. Own save, reason and audit row. */
export function CustomWidgets({ addOpen, onAddClose }: { addOpen: boolean; onAddClose: () => void }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useCustomWidgets();
  const set = useSetCustomWidgets();
  const regs = useRegisterDefs();
  const [name, setName] = useState({ en: "", ar: "" });
  const [reg, setReg] = useState("");
  const [tree, setTree] = useState<FilterTree>({ op: "and", items: [] });
  const [measure, setMeasure] = useState<(typeof MEASURES)[number]>("count");
  const [chart, setChart] = useState<(typeof CHARTS)[number]>("none");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sla, setSla] = useState("30");
  const [removing, setRemoving] = useState<string | null>(null);
  const fields = useFilterFields(reg ? `register-${reg}` : "", !!reg);
  const views = useSavedViews(reg ? `register-${reg}` : "");
  if (!q.data) return null;
  const s = q.data;
  const dates = (fields.data?.items ?? []).filter((f) => f.type === "date");
  const regName = (k: string) => {
    const d = regs.data?.find((x) => x.register_key === k);
    return d ? (i18n.language === "ar" && d.name_ar) || d.name_en : k;
  };
  const invalid = !name.en.trim() || !reg || (measure === "avg_days" && (!from || !to || from === to)) || (measure === "overdue_share" && !(Number.isInteger(Number(sla)) && Number(sla) >= 1 && Number(sla) <= 365)) || s.items.length >= 30;
  const reset = () => { setName({ en: "", ar: "" }); setReg(""); setTree({ op: "and", items: [] }); setMeasure("count"); setChart("none"); setFrom(""); setTo(""); setSla("30"); };
  const item = (): CustomWidget => ({
    code: nextCustomCode(s.items), name_en: name.en.trim(), name_ar: name.ar.trim(), register_key: reg, ...(tree.items.length ? { filter: tree } : {}),
    measure, date_from: measure === "avg_days" ? from : null, date_to: measure === "avg_days" ? to : null, ...(measure === "overdue_share" ? { sla_days: Number(sla) } : {}), chart,
  });
  const save = (items: CustomWidget[], reason: string, done: () => void) =>
    set.mutate({ version: s.version, body: { items, reason } }, { onSuccess: () => { toast(t("settings.audited")); done(); } });
  return (
    <fieldset className="space-y-2 rounded-md border border-line p-3" data-testid="custom-widgets">
      <legend className="px-1 text-sm font-semibold">{t("customWidgets.title")}</legend>
      <p className="text-xs text-mute">{t("customWidgets.note")}</p>
      {s.items.length === 0 ? (
        <p className="text-sm text-mute" data-testid="custom-widgets-empty">{t("customWidgets.empty")}</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {s.items.map((w) => (
            <li key={w.code} className="flex flex-wrap items-center gap-2" data-testid={`custom-widget-${w.code}`}>
              <b>{(i18n.language === "ar" && w.name_ar) || w.name_en}</b>
              <span className="text-mute">{regName(w.register_key)} / {t(`customWidgets.measure.${w.measure}`)}</span>
              <button className="btn text-xs" title={t("customWidgets.remove_hint")} data-testid={`custom-widget-remove-${w.code}`} onClick={() => setRemoving(w.code)}>{t("customWidgets.remove")}</button>
            </li>
          ))}
        </ul>
      )}
      {removing && (
        <FormDialog open onClose={() => setRemoving(null)} testid="custom-widget-remove-dialog" title={t("customWidgets.remove")} busy={set.isPending}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(s.items.filter((x) => x.code !== removing), reason, () => setRemoving(null))} />
      )}
      {addOpen && (
        <FormDialog open wide onClose={() => { reset(); onAddClose(); }} testid="custom-widget-dialog" title={t("customWidgets.new")} busy={set.isPending} disabled={invalid}
          error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save([...s.items, item()], reason, () => { reset(); onAddClose(); })}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{t("customWidgets.name_en")}
              <input className="input mt-1" maxLength={80} data-testid="custom-widget-name-en" value={name.en} onChange={(e) => setName({ ...name, en: e.target.value })} />
            </label>
            <label className="block text-sm">{t("customWidgets.name_ar")}
              <input className="input mt-1" maxLength={80} dir="rtl" data-testid="custom-widget-name-ar" value={name.ar} onChange={(e) => setName({ ...name, ar: e.target.value })} />
            </label>
          </div>
          <label className="block text-sm" title={t("customWidgets.kind_hint")}>{t("customWidgets.kind_label")}
            <select className="input mt-1" data-testid="custom-widget-kind" value={kindOf(measure, chart)?.id ?? ""}
              onChange={(e) => { const k = WIDGET_KINDS.find((x) => x.id === e.target.value); if (k) { setMeasure(k.measure); setChart(k.chart); } }}>
              <option value="">{t("customWidgets.kind.custom")}</option>
              {WIDGET_KINDS.map((k) => <option key={k.id} value={k.id}>{t(`customWidgets.kind.${k.id}`)}</option>)}
            </select>
          </label>
          <label className="block text-sm" title={t("customWidgets.register_hint")}>{t("customWidgets.register")}
            <select className="input mt-1" data-testid="custom-widget-register" value={reg} onChange={(e) => { setReg(e.target.value); setTree({ op: "and", items: [] }); setFrom(""); setTo(""); }}>
              <option value="">{t("customWidgets.pick")}</option>
              {(regs.data ?? []).map((d) => <option key={d.register_key} value={d.register_key}>{(i18n.language === "ar" && d.name_ar) || d.name_en}</option>)}
            </select>
          </label>
          {reg && (views.data?.items ?? []).some((v) => v.filters.advanced) && (
            <label className="block text-sm" title={t("customWidgets.view_hint")}>{t("customWidgets.view_label")}
              <select className="input mt-1" data-testid="custom-widget-view" value="" onChange={(e) => {
                const v = (views.data?.items ?? []).find((x) => x.id === e.target.value);
                if (v?.filters.advanced) setTree(v.filters.advanced as FilterTree);
              }}>
                <option value="">{t("customWidgets.view_pick")}</option>
                {(views.data?.items ?? []).filter((v) => v.filters.advanced).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
          )}
          {reg && fields.data && (
            <div className="space-y-1" data-testid="custom-widget-filter">
              <p className="text-sm font-semibold">{t("customWidgets.filter")}</p>
              <FilterTreeEditor tree={tree} fields={fields.data.items} screen={`register-${reg}`} onChange={setTree} />
            </div>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{t("customWidgets.measure_label")}
              <select className="input mt-1" data-testid="custom-widget-measure" value={measure} onChange={(e) => setMeasure(e.target.value as typeof measure)}>
                {MEASURES.map((m) => <option key={m} value={m} title={t(`customWidgets.measure_hint.${m}`)}>{t(`customWidgets.measure.${m}`)}</option>)}
              </select>
            </label>
            <label className="block text-sm">{t("customWidgets.chart")}
              <select className="input mt-1" data-testid="custom-widget-chart" value={chart} onChange={(e) => setChart(e.target.value as typeof chart)}>
                {CHARTS.map((c) => <option key={c} value={c}>{t(`customWidgets.chart_${c}`)}</option>)}
              </select>
            </label>
          </div>
          {measure === "overdue_share" && (
            <label className="block text-sm" title={t("customWidgets.sla_days_hint")}>{t("customWidgets.sla_days")}
              <input type="number" min={1} max={365} className="input mt-1 w-28" data-testid="custom-widget-sla-days" value={sla} onChange={(e) => setSla(e.target.value)} />
            </label>
          )}
          {measure === "avg_days" && (
            <div className="grid gap-3 sm:grid-cols-2">
              {([["from", from, setFrom], ["to", to, setTo]] as const).map(([k, val, fn]) => (
                <label key={k} className="block text-sm">{t(`customWidgets.date_${k}`)}
                  <select className="input mt-1" data-testid={`custom-widget-date-${k}`} value={val} onChange={(e) => fn(e.target.value)}>
                    <option value="">{t("customWidgets.pick")}</option>
                    {dates.map((f) => <option key={f.key} value={f.key}>{(i18n.language === "ar" && f.label_ar) || f.label_en}</option>)}
                  </select>
                </label>
              ))}
            </div>
          )}
        </FormDialog>
      )}
    </fieldset>
  );
}
