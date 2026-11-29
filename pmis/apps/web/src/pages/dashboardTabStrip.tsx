import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { DashTab } from "./dashboardTabs";

/**
 * The tab strip of the dashboard: PMO is the whole project, CW and TE are parts of it. Design only: which tabs a person has (allowedTabs), the default tab
 * (resolveTab) and the view filter of a tab (tabView) are decided by dashboardTabs.ts and the role, exactly as before. A person without PMO sees their own part(s)
 * and no parent. Buttons keep role=tab and the testids dash-tab-pmo, dash-tab-cw, dash-tab-te. The Settings tab styling (btn, btn-accent) is reused.
 */
export function DashTabStrip({
  tabs,
  tab,
  available,
  onSelect,
}: {
  tabs: readonly DashTab[];
  tab: DashTab;
  available: (k: DashTab) => boolean;
  onSelect: (k: DashTab) => void;
}) {
  const { t } = useTranslation();
  const hasPmo = tabs.includes("pmo");
  const parts = tabs.filter((k) => k !== "pmo");
  const btn = (k: DashTab, extra = "") => {
    const on = tab === k;
    const ok = available(k);
    return (
      <button
        key={k}
        role="tab"
        aria-selected={on}
        disabled={!ok}
        title={ok ? undefined : t("dash.tabs.unavailable")}
        className={`btn ${on ? "btn-accent" : ""} ${extra}`}
        data-testid={`dash-tab-${k}`}
        onClick={() => onSelect(k)}
      >
        {k === "pmo" ? (
          <span className="flex flex-col items-start text-start leading-tight">
            <span className="text-base font-bold">{t("dash.tabs.pmo")}</span>
            <span className="text-xs font-normal opacity-80">{t("dash.tabs.pmo_whole")}</span>
          </span>
        ) : (
          t(`dash.tabs.${k}`)
        )}
      </button>
    );
  };
  return (
    <div className="print:hidden" data-testid="dash-tab-strip">
      <div role="tablist" aria-label={t("dash.tabs.label")} className="flex flex-col gap-0" data-testid="dash-tabs">
        {hasPmo && btn("pmo", "w-full justify-start px-4 py-2.5 sm:w-auto sm:min-w-56")}
        {hasPmo && parts.length > 0 && (
          <div className="ms-6 h-3 w-px bg-line" aria-hidden="true" data-testid="dash-tab-connector" />
        )}
        {parts.length > 0 && (
          <div className={`grid grid-cols-2 gap-2 sm:flex ${hasPmo ? "border-s border-line ps-3 ms-6" : ""}`} data-testid="dash-tab-parts">
            {parts.map((k) => btn(k, "w-full justify-center sm:w-auto"))}
          </div>
        )}
      </div>
      {tab !== "pmo" && (
        <nav aria-label={t("dash.tabs.breadcrumb")} className="mt-2 flex flex-wrap items-center gap-1 text-sm" data-testid="dash-breadcrumb">
          {hasPmo && (
            <>
              <button type="button" className="text-accent hover:underline" data-testid="dash-breadcrumb-pmo" onClick={() => onSelect("pmo")}>
                {t("dash.tabs.pmo")}
              </button>
              <ChevronRight size={14} className="text-mute rtl:rotate-180" aria-hidden="true" />
            </>
          )}
          <span aria-current="page" className="font-semibold" data-testid="dash-breadcrumb-current">
            {t(`dash.tabs.${tab}_full`)}
          </span>
          {hasPmo && (
            <button type="button" className="ms-3 text-mute underline hover:text-ink" data-testid="dash-back-whole" onClick={() => onSelect("pmo")}>
              {t("dash.tabs.back_whole")}
            </button>
          )}
        </nav>
      )}
    </div>
  );
}
