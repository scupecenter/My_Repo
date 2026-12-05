import { useRef } from "react";
import { useTranslation } from "react-i18next";
import type { DashTab } from "./dashboardTabs";

/**
 * The scope strip of the dashboard: PMO is the whole project, CW and TE are parts of it. Design only: which tabs a person has (allowedTabs), the default tab
 * (resolveTab) and the view filter of a tab (tabView) are decided by dashboardTabs.ts and the role, exactly as before. A person without PMO sees their own part(s)
 * and no parent. Buttons keep role=tab and the testids dash-tab-pmo, dash-tab-cw, dash-tab-te. The site counts come from the real data (the caller passes them).
 */
const ICON: Record<DashTab, string> = {
  pmo: "M12 3 3 8l9 5 9-5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5",
  cw: "M3 21h18M5 21V10l7-5 7 5v11M9 21v-6h6v6",
  te: "M12 12v9M8 21h8M7.5 7.5a6.4 6.4 0 0 0 0 9M16.5 7.5a6.4 6.4 0 0 1 0 9M4.5 4.5a10.6 10.6 0 0 0 0 15M19.5 4.5a10.6 10.6 0 0 1 0 15",
};

export function DashTabStrip({
  tabs,
  tab,
  available,
  onSelect,
  counts = {},
  pcts = {},
}: {
  tabs: readonly DashTab[];
  tab: DashTab;
  available: (k: DashTab) => boolean;
  onSelect: (k: DashTab) => void;
  /** sites in each scope, from the dashboard data (absent while loading) */
  counts?: Partial<Record<DashTab, number>>;
  /** weighted progress (0 to 100) of each scope, from its own Project Status figure; a scope without a figure shows none */
  pcts?: Partial<Record<DashTab, number | null>>;
}) {
  const { t } = useTranslation();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  /* DB-T: the tablist keyboard pattern (WAI tabs): the arrows move between the tabs (in RTL the other way), Home and End jump to the ends;
     the focused tab is chosen with Enter or Space (the buttons keep their click), so an arrow pass does not refetch the dashboard. */
  const onTabsKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    const i = tabs.findIndex((_, n) => tabRefs.current[n] === e.target);
    if (i < 0) return;
    e.preventDefault();
    const forward = document.dir === "rtl" ? e.key === "ArrowLeft" : e.key === "ArrowRight";
    const j = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : forward ? (i + 1) % tabs.length : (i - 1 + tabs.length) % tabs.length;
    tabRefs.current[j]?.focus();
  };
  const hasPmo = tabs.includes("pmo");
  const parts = tabs.filter((k) => k !== "pmo");
  const btn = (k: DashTab, cls: string) => {
    const ok = available(k);
    return (
      <button
        key={k}
        type="button"
        role="tab"
        ref={(el) => { tabRefs.current[tabs.indexOf(k)] = el; }}
        aria-selected={tab === k}
        aria-disabled={!ok || undefined}
        tabIndex={tab === k ? 0 : -1}
        title={ok ? undefined : t("dash.tabs.unavailable")}
        className={`sc ${cls} ${tab === k ? "on" : ""} ${ok ? "" : "cursor-not-allowed opacity-50"}`}
        data-testid={`dash-tab-${k}`}
        onClick={() => { if (ok) onSelect(k); }}
      >
        <span className="scb">
          <svg viewBox="0 0 24 24" className="sci" aria-hidden="true">
            <path d={ICON[k]} />
          </svg>
        </span>
        <span className="sct">
          <b>{t(`dash.tabs.${k}`)}</b>
          <small>{t(`dash.tabs.${k}_sub`)}</small>
        </span>
        {typeof pcts[k] === "number" && (
          <span className="scp" data-testid={`dash-tab-pct-${k}`} aria-label={`${t("dash.tabs.progress")} ${(pcts[k] as number).toFixed(1)}%`}>
            {(pcts[k] as number).toFixed(1)}%
            <em>{t("dash.tabs.progress")}</em>
          </span>
        )}
        {counts[k] !== undefined && (
          <span className="scn" data-testid={`dash-tab-count-${k}`}>
            {new Intl.NumberFormat().format(counts[k] as number)}
            <em>{t("dash.tabs.sites")}</em>
          </span>
        )}
      </button>
    );
  };
  return (
    <div className="print:hidden" data-testid="dash-tab-strip">
      <div role="tablist" aria-label={t("dash.tabs.label")} className="scope" data-testid="dash-tabs" onKeyDown={onTabsKeyDown}>
        {hasPmo && btn("pmo", "sp")}
        {parts.length > 0 && (
          <span className={hasPmo ? "sck" : "flex"} data-testid="dash-tab-parts">
            {hasPmo && (
              <span className="scl" data-testid="dash-tab-connector">
                {t("dash.tabs.parts_of")}
              </span>
            )}
            <span className="sckr">{parts.map((k) => btn(k, "sc2"))}</span>
          </span>
        )}
      </div>
      {tab !== "pmo" && (
        <nav aria-label={t("dash.tabs.breadcrumb")} className="scc mt-2" data-testid="dash-breadcrumb">
          {hasPmo && (
            <>
              <span data-testid="dash-breadcrumb-pmo">{t("dash.tabs.pmo")}</span>
              <i aria-hidden="true">{document.dir === "rtl" ? "‹" : "›"}</i>
            </>
          )}
          <b aria-current="page" data-testid="dash-breadcrumb-current">
            {t(`dash.tabs.${tab}_full`)}
          </b>
          {hasPmo && (
            <button type="button" className="sclnk" data-testid="dash-back-whole" onClick={() => onSelect("pmo")}>
              {t("dash.tabs.back_whole")}
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
