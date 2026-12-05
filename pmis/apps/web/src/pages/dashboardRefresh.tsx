import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadPref, savePref } from "@/lib/localPref";
import { fmtDateTime } from "@/lib/time";

/**
 * DB-5/7: "last updated" with date and time at the top of the dashboard, a manual refresh button and an automatic refresh (on by default, every 5 minutes;
 * 1, 5, 15 or off). Pure helpers first, so the rules are unit tested.
 */
export const REFRESH_CHOICES = [0, 1, 5, 15] as const;
export const REFRESH_DEFAULT = 5;
/** The shortest period ever used, whatever is stored (the rate limit of the API stays respected). */
export const REFRESH_MIN_MS = 30_000;

export const readRefreshMinutes = (): number => {
  const v = Number(loadPref<number>("dash.refreshMin", REFRESH_DEFAULT));
  return (REFRESH_CHOICES as readonly number[]).includes(v) ? v : REFRESH_DEFAULT;
};
export const refreshMs = (minutes: number): number => (minutes > 0 ? Math.max(REFRESH_MIN_MS, minutes * 60_000) : 0);

/** The queries of the cards that follow live data. The snapshot based ones (weekly S-curve, sparklines) keep their frozen values and are not refetched. */
const LIVE = new Set(["dashboard", "dashboard-extras", "dashboard-ops", "project-status-by-phase", "dashboard-site-map", "dashboard-activity-calendar", "dashboard-issues-trend"]);
export const isLiveDashboardKey = (key: readonly unknown[]): boolean => typeof key[0] === "string" && LIVE.has(key[0]);

export function DashRefresh({ updatedAt, fetching }: { updatedAt: number; fetching: boolean }) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState<number>(readRefreshMinutes);
  const last = useRef(0);
  const refresh = useCallback(() => {
    last.current = Date.now();
    // only the queries that are mounted (the cards in view) are refetched; nothing is fetched for a hidden card
    void qc.invalidateQueries({ predicate: (q) => isLiveDashboardKey(q.queryKey), refetchType: "active" });
  }, [qc]);
  useEffect(() => {
    const ms = refreshMs(minutes);
    if (!ms) return;
    if (!last.current) last.current = Date.now();
    const tick = () => { if (!document.hidden && Date.now() - last.current >= ms) refresh(); };
    const id = window.setInterval(tick, Math.min(ms, 15_000));
    document.addEventListener("visibilitychange", tick); // a tab that was hidden catches up when it is shown again
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", tick); };
  }, [minutes, refresh]);
  return (
    <span className="flex flex-wrap items-center gap-2 text-sm print:hidden" data-testid="dash-refresh">
      <span className="text-mute" data-testid="dash-updated" title={t("dash.refresh.updated_hint")}>
        {t("dash.refresh.updated", { at: updatedAt ? fmtDateTime(new Date(updatedAt).toISOString(), i18n.language) : "–" })}
      </span>
      <button type="button" className="btn px-2" data-testid="dash-refresh-now" onClick={refresh} disabled={fetching} title={t("dash.refresh.now_hint")} aria-label={t("dash.refresh.now")}>
        <RefreshCw size={14} className={fetching ? "animate-spin" : ""} aria-hidden="true" />
      </button>
      <label className="flex items-center gap-1 text-mute" title={t("dash.refresh.auto_hint")}>
        {t("dash.refresh.auto")}
        <select
          className="input w-auto py-0.5"
          data-testid="dash-refresh-auto"
          value={minutes}
          onChange={(e) => { const n = Number(e.target.value); setMinutes(n); savePref("dash.refreshMin", n); }}
        >
          {REFRESH_CHOICES.map((m) => <option key={m} value={m}>{m === 0 ? t("dash.refresh.off") : t("dash.refresh.every", { n: m })}</option>)}
        </select>
      </label>
    </span>
  );
}
