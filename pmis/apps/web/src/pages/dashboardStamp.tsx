import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { loadPref, savePref } from "@/lib/localPref";
import { fmtDateTime } from "@/lib/time";
import { useExtra } from "@/lib/uiExtras";
import { isLiveDashboardKey } from "./dashboardRefresh";

/**
 * DB-5, second part: a small line on each dashboard card with when its figures were last read and where they come from. A personal choice of this browser
 * (key `dash.cardStamp`, on by default), switched in Settings > Screens > Dashboard. Hidden in print.
 */
export const STAMP_KEY = "dash.cardStamp";
export const readCardStamp = (): boolean => loadPref<boolean>(STAMP_KEY, true) !== false;
export const writeCardStamp = (on: boolean): void => { savePref(STAMP_KEY, on); window.dispatchEvent(new Event("dash-stamp")); };

/** Which query family feeds a card, by the card's test id. The default is the main dashboard read. */
export function stampSource(testid: string): { family: string; label: string } {
  if (/-map/.test(testid)) return { family: "dashboard-site-map", label: "dash.refresh.stamp_map" };
  if (/dash-ps|phase/.test(testid)) return { family: "project-status-by-phase", label: "dash.refresh.stamp_phase" };
  if (/^dash-ops|-ops-|^dash-cmp|^dash-inv|^dash-fin|^dash-wh|^dash-stale|^dash-chg/.test(testid)) return { family: "dashboard-ops", label: "dash.refresh.stamp_ops" };
  return { family: "dashboard", label: "dash.refresh.stamp_dash" };
}

/** The newest read time of the live queries of one family (0 when none has loaded). */
export function useFamilyUpdatedAt(family: string): number {
  const qc = useQueryClient();
  const read = () => Math.max(0, ...qc.getQueryCache().findAll({ predicate: (q) => isLiveDashboardKey(q.queryKey) && q.queryKey[0] === family }).map((q) => q.state.dataUpdatedAt));
  const [at, setAt] = useState(read);
  useEffect(() => qc.getQueryCache().subscribe(() => setAt(read())), []); // eslint-disable-line react-hooks/exhaustive-deps
  return at;
}

export function useCardStamp(): boolean {
  const [on, setOn] = useState(readCardStamp);
  useEffect(() => { const f = () => setOn(readCardStamp()); window.addEventListener("dash-stamp", f); return () => window.removeEventListener("dash-stamp", f); }, []);
  return on;
}

export function CardStamp({ testid }: { testid: string }) {
  const { t, i18n } = useTranslation();
  const on = useCardStamp();
  const extraOn = useExtra("dash_card_stamps");
  const src = stampSource(testid);
  const at = useFamilyUpdatedAt(src.family);
  if (!on || !extraOn || !at) return null;
  return (
    <p className="mt-2 text-xs text-mute print:hidden" data-testid={`${testid}-stamp`}>
      {t("dash.refresh.stamp", { at: fmtDateTime(new Date(at).toISOString(), i18n.language), src: t(src.label) })}
    </p>
  );
}
