import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { Filter, X } from "lucide-react";
import { loadPref, savePref } from "@/lib/localPref";
import { Button } from '@/components/ui';

/** DB-P9 (migration 1073): a default filter per user. It is kept in this browser under the user's id (like the personal card layout), never on the server, and never changes what the user may see. */
export const FILTER_KEYS = ["region_id", "cluster_code", "scenario", "project_phase", "stream", "view", "adv"] as const;
export type DefaultFilter = Partial<Record<(typeof FILTER_KEYS)[number], string>>;
const key = (user: string) => `dash.defaultFilter.${user}`;

export const loadDefaultFilter = (user: string | undefined): DefaultFilter | null => {
  if (!user) return null;
  const v = loadPref<DefaultFilter | null>(key(user), null);
  if (!v || typeof v !== "object") return null;
  const out: DefaultFilter = {};
  for (const k of FILTER_KEYS) if (typeof v[k] === "string" && v[k]) out[k] = v[k];
  return Object.keys(out).length ? out : null;
};
export const saveDefaultFilter = (user: string, f: DefaultFilter | null): void => savePref(key(user), f);

/** The filter the page has now (only the saved kinds; the reference date is a moment, not a default). */
export const currentFilter = (sp: URLSearchParams): DefaultFilter => {
  const out: DefaultFilter = {};
  for (const k of FILTER_KEYS) { const v = sp.get(k); if (v) out[k] = v; }
  return out;
};
export const sameFilter = (a: DefaultFilter, b: DefaultFilter): boolean =>
  FILTER_KEYS.every((k) => (a[k] ?? "") === (b[k] ?? ""));
/** True when the URL carries no filter of its own, so the default may apply. */
export const noOwnFilter = (sp: URLSearchParams): boolean => FILTER_KEYS.every((k) => !sp.get(k)) && !sp.get("ref_date") && !sp.get("cmp");

/** Applies the default once when the page opens without a filter of its own. */
export function useApplyDefaultFilter(opts: { on: boolean; user: string | undefined; sp: URLSearchParams; apply: (f: DefaultFilter) => void }) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current || !opts.on || !opts.user) return;
    done.current = true;
    if (!noOwnFilter(opts.sp)) return;
    const f = loadDefaultFilter(opts.user);
    if (f) opts.apply(f);
  }, [opts]);
}

/** Shows that the default is in force, and saves or removes it. */
export function DefaultFilterBar({ user, sp, banner, onClear }: { user: string; sp: URLSearchParams; banner: boolean; onClear: () => void }) {
  const { t } = useTranslation();
  const saved = loadDefaultFilter(user);
  const cur = currentFilter(sp);
  const has = Object.keys(cur).length > 0;
  const active = !!saved && sameFilter(saved, cur);
  const rerender = () => window.dispatchEvent(new Event("storage"));
  return (
    <span className="flex flex-wrap items-center gap-2" data-testid="dash-default-filter">
      {active && banner && (
        <span className="chip border border-accent" role="status" data-testid="dash-default-active">
          <Filter size={14} aria-hidden />
          {t("ddf.active")}
          <button type="button" className="ms-1" aria-label={t("ddf.clear_view")} title={t("ddf.clear_view")} data-testid="dash-default-clear-view" onClick={onClear}><X size={14} /></button>
        </span>
      )}
      {has && !active && (
        <Button type="button" data-testid="dash-default-save" title={t("ddf.save_hint")} onClick={() => { saveDefaultFilter(user, cur); rerender(); }}>{t("ddf.save")}</Button>
      )}
      {saved && (
        <Button type="button" data-testid="dash-default-remove" title={t("ddf.remove_hint")} onClick={() => { saveDefaultFilter(user, null); rerender(); }}>{t("ddf.remove")}</Button>
      )}
    </span>
  );
}
