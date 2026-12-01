import { useState } from "react";
import { useTranslation } from "react-i18next";
import { savePref } from "@/lib/localPref";
import { readCardStamp, writeCardStamp } from "../dashboardStamp";
import { readRefreshMinutes, REFRESH_CHOICES } from "../dashboardRefresh";

/** Settings > Screens > Dashboard: the two personal view choices of DB items 5 and 7 (auto refresh period, per-card stamp). Kept in this browser; no server setting. */
export function DashStampSettings() {
  const { t } = useTranslation();
  const [stamp, setStamp] = useState(readCardStamp);
  const [min, setMin] = useState(readRefreshMinutes);
  return (
    <section className="card space-y-3 p-4" data-testid="dash-stamp-settings">
      <h2 className="font-bold">{t("dash.refresh.prefs_title")}</h2>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" data-testid="dash-stamp-toggle" checked={stamp} onChange={(e) => { setStamp(e.target.checked); writeCardStamp(e.target.checked); }} />
        {t("dash.refresh.stamp_show")}
      </label>
      <label className="flex items-center gap-2 text-sm">
        {t("dash.refresh.auto")}
        <select className="input w-auto py-0.5" data-testid="dash-stamp-auto" value={min} onChange={(e) => { const n = Number(e.target.value); setMin(n); savePref("dash.refreshMin", n); }}>
          {REFRESH_CHOICES.map((m) => <option key={m} value={m}>{m === 0 ? t("dash.refresh.off") : t("dash.refresh.every", { n: m })}</option>)}
        </select>
      </label>
      <p className="text-xs text-mute">{t("dash.refresh.stamp_note")}</p>
    </section>
  );
}
