import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useHandoverClosing } from "@/api/handoverClose";

const TONE: Record<string, string> = { closed: "bg-doneBg text-doneInk", surplus: "bg-waitBg text-waitInk", shortfall: "bg-lateBg text-lateInk", no_usage: "bg-openBg text-openInk" };

/** Warehouse tab (contract 0.15.8064, G-16): stock at handover for every visible site, biggest variance first, filter by state. Empty while the switch is off. */
export function HandoverStockTable() {
  const { t } = useTranslation();
  const [state, setState] = useState("");
  const q = useHandoverClosing();
  const all = q.data?.enabled ? q.data.items : [];
  const items = state ? all.filter((i) => i.state === state) : all;
  return (
    <div data-testid="wh-handover">
      {q.data && !q.data.enabled && <p className="mb-2 text-sm text-mute" data-testid="wh-handover-off">{t("handoverClose.off")}</p>}
      <select className="input mb-2 w-auto" aria-label={t("handoverClose.state")} data-testid="wh-handover-filter" value={state} onChange={(e) => setState(e.target.value)}>
        <option value="">{t("wh.all_statuses")}</option>
        {["closed", "surplus", "shortfall", "no_usage"].map((x) => <option key={x} value={x}>{t(`handoverClose.state_${x}`)}</option>)}
      </select>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" data-testid="wh-handover-table">
          <thead><tr className="text-start text-mute">
            {["site", "item", "handover_date", "net", "used", "variance", "state"].map((c) => <th key={c} className="px-2 py-1 text-start">{t(`handoverClose.col_${c}`)}</th>)}
          </tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={`${i.site_id}-${i.item_id}`} className="border-t border-line" data-testid={`wh-handover-${i.site_code}-${i.item_code}`} data-state={i.state}>
                <td className="px-2 py-1 mono font-bold"><Link className="underline" to={`/sites/${i.site_id}?tab=warehouse`}>{i.site_code}</Link></td>
                <td className="px-2 py-1"><span className="mono">{i.item_code}</span> {i.item_name}</td>
                <td className="px-2 py-1 mono">{i.handover_date ?? "—"}</td>
                <td className="px-2 py-1 mono">{i.net} {i.unit}</td>
                <td className="px-2 py-1 mono">{i.used ?? "—"}</td>
                <td className="px-2 py-1 mono">{i.variance ?? "—"}</td>
                <td className="px-2 py-1"><span className={`chip ${TONE[i.state] ?? ""}`}>{t(`handoverClose.state_${i.state}`)}</span></td>
              </tr>))}
            {q.isSuccess && items.length === 0 && <tr><td className="px-2 py-3 text-mute" colSpan={7}>{t("wh.empty")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
