import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useDashboardWarehouseStock } from "@/api/dashboard";
import { useRegions } from "@/api/sites";
import { ApiError } from "@/api/client";
import { tripoliToday } from "@/lib/today";
import { StandardTable } from "@/components/StandardTable";
import { Card, num } from "./dashboardBits";

type StockGroup = NonNullable<ReturnType<typeof useDashboardWarehouseStock>["data"]>["groups"][number];

const PERIODS = [7, 30, 90] as const;
const addDays = (iso: string, n: number) => new Date(new Date(`${iso}T00:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Warehouse stock (contract 0.15.593): per item group what was received, issued and returned in the period, and what is on hand and available today.
 * The numbers are the posted movements of Warehouse; on hand and available are the figures of Warehouse > Stock. Read only. A caller without warehouse
 * rights sees nothing (the card hides itself).
 */
export function WarehouseStockCard() {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === "ar";
  const [days, setDays] = useState<(typeof PERIODS)[number]>(30);
  const [open, setOpen] = useState<string | null>(null);
  const to = tripoliToday();
  const from = addDays(to, -(days - 1));
  const q = useDashboardWarehouseStock(from, to);
  const regions = useRegions();
  if (q.error instanceof ApiError && q.error.status === 403) return null;
  const idxOf = (group: string) => (q.data?.groups ?? []).findIndex((x) => x.group === group);
  const regionName = (id: number) => {
    const r = regions.data?.find((x) => x.id === id);
    return (ar && r?.name_ar ? r.name_ar : r?.name_en) ?? `#${id}`;
  };
  return (
    <Card title={t("dash.stock.title")} testid="dash-stock" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute">{t("dash.stock.hint")}</p>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-mute" title={t("dash.stock.period_hint")}>{t("dash.stock.period")}</span>
        {PERIODS.map((d) => (
          <button key={d} type="button" className={`btn ${days === d ? "btn-primary" : ""}`} aria-pressed={days === d} data-testid={`dash-stock-period-${d}`} onClick={() => setDays(d)}>
            {t("dash.stock.days", { n: d })}
          </button>
        ))}
        <Link to="/warehouse?tab=stock" className="btn ms-auto" data-testid="dash-stock-link" title={t("dash.stock.open_hint")}>
          {t("dash.stock.open")}
        </Link>
      </div>
      {!q.data ? (
        <p className="text-mute" role="status" data-testid="dash-stock-loading">{q.isError ? t("dash.stock.error") : t("common.loading")}</p>
      ) : q.data.groups.length === 0 ? (
        <p className="text-mute" data-testid="dash-stock-empty">{t("dash.stock.empty")}</p>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-sm" data-testid="dash-stock-totals">
            {(["received", "issued", "returned", "on_hand", "available"] as const).map((k) => (
              <span key={k} className="chip border border-line" title={t(`dash.stock.hint_${k}`)} data-testid={`dash-stock-total-${k}`}>
                {t(`dash.stock.col_${k}`)} <b className="ms-1 tnum">{num(q.data.totals[k])}</b>
              </span>
            ))}
          </div>
          <StandardTable<StockGroup> screen="dash-stock" testid="dash-stock-table" ariaLabel={t("dash.stock.title")} search={false} export={false} exportName="dash-stock" noun="items"
            cols={[
              { id: "group", label: t("dash.stock.col_group"), w: 220, pinned: true, multi: true, text: (g) => g.group, cell: (g) => (
                <>
                  {g.group}
                  {g.mixed_units && <span className="ms-1 text-xs text-mute" title={t("dash.stock.mixed_hint")} data-testid={`dash-stock-mixed-${idxOf(g.group)}`}>({t("dash.stock.mixed")})</span>}
                </>
              ) },
              ...(["received", "issued", "returned", "on_hand", "available"] as const).map((k) => ({ id: k, label: t(`dash.stock.col_${k}`), w: 110, text: (g: StockGroup) => String(g[k]), cell: (g: StockGroup) => <span className="tnum">{num(g[k])}</span> })),
            ]}
            rows={q.data.groups} rowId={(g) => g.group} rowTestId={(g) => `dash-stock-row-${idxOf(g.group)}`}
            onOpen={(g) => setOpen(open === g.group ? null : g.group)}
            rowExpand={(g) => (open === g.group ? (
              <div style={{ gridColumn: "1 / -1" }} className="pb-2 ps-4 text-xs text-mute" data-testid={`dash-stock-regions-${idxOf(g.group)}`}>
                {g.by_region.length === 0
                  ? t("dash.stock.no_regions")
                  : g.by_region.map((r) => `${regionName(r.region_id)}: ${t("dash.stock.col_issued")} ${num(r.issued)}, ${t("dash.stock.col_returned")} ${num(r.returned)}`).join(" · ")}
              </div>
            ) : null)} />
          <p className="mt-2 text-xs text-mute" data-testid="dash-stock-basis">{t("dash.stock.basis", { from: q.data.from, to: q.data.to })}</p>
        </>
      )}
    </Card>
  );
}
