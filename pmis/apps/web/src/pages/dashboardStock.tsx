import { LoadingSkeleton } from '@/components/States';
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useDashboardWarehouseStock } from "@/api/dashboard";
import { useRegions } from "@/api/sites";
import { ApiError } from "@/api/client";
import { tripoliToday } from "@/lib/today";
import { RAG_TONE, type RagTone } from "@/lib/rag";
import { StandardTable, type StdCol } from "@/components/StandardTable";
import { Card, num } from "./dashboardBits";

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
  const groups = (q.data?.groups ?? []).map((g, i) => ({ ...g, i }));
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
      {q.isError ? (
        <p className="text-mute" role="alert" data-testid="dash-stock-error">{t("dash.stock.error")} <button type="button" className="btn ms-2" data-testid="dash-stock-retry" onClick={() => void q.refetch()}>{t("states.retry")}</button></p>
      ) : !q.data ? (
        <LoadingSkeleton rows={3} height={120} testid="dash-stock-loading" />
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
            {/* ENG-19 (0.15.4918): the two warehouse contexts colour the totals while they are on (Settings > RAG thresholds) */}
            {(["receive_rate", "shortage_pct"] as const).map((k) => {
              const rag = (q.data.totals[`${k}_rag` as const] ?? null) as RagTone | "null" | null;
              const v = q.data.totals[k];
              if (v === undefined || v === null) return null;
              const tone = rag && rag !== "null" ? RAG_TONE[rag] : "border border-line";
              return (
                <span key={k} className={`chip ${tone}`} title={t(`dash.stock.hint_${k}`)} data-testid={`dash-stock-total-${k}`} data-colour={rag && rag !== "null" ? rag : undefined}>
                  {t(`dash.stock.col_${k}`)} <b className="ms-1 tnum">{num(v)}%</b>
                </span>
              );
            })}
          </div>
          <div className="overflow-x-auto" tabIndex={0} role="region" aria-label={t("dash.stock.title")}>
            <StandardTable screen="dash-stock" testid="dash-stock-table" cols={([
              { id: 'group', label: t("dash.stock.col_group"), w: 220, cell: (g) => <>{g.group}{g.mixed_units && <span className="ms-1 text-xs text-mute" title={t("dash.stock.mixed_hint")} data-testid={`dash-stock-mixed-${g.i}`}>({t("dash.stock.mixed")})</span>}</>, text: (g) => g.group },
              { id: 'received', label: t("dash.stock.col_received"), w: 100, cell: (g) => <span className="block text-end tnum">{num(g.received)}</span>, text: (g) => String(g.received) },
              { id: 'issued', label: t("dash.stock.col_issued"), w: 100, cell: (g) => <span className="block text-end tnum">{num(g.issued)}</span>, text: (g) => String(g.issued) },
              { id: 'returned', label: t("dash.stock.col_returned"), w: 100, cell: (g) => <span className="block text-end tnum">{num(g.returned)}</span>, text: (g) => String(g.returned) },
              { id: 'on_hand', label: t("dash.stock.col_on_hand"), w: 100, cell: (g) => <span className="block text-end tnum">{num(g.on_hand)}</span>, text: (g) => String(g.on_hand) },
              { id: 'available', label: t("dash.stock.col_available"), w: 100, cell: (g) => <span className="block text-end tnum">{num(g.available)}</span>, text: (g) => String(g.available) },
            ] as StdCol<(typeof groups)[number]>[])} rows={groups} rowId={(g) => g.group} rowTestId={(g) => `dash-stock-row-${g.i}`}
              onOpen={(g) => setOpen(open === g.group ? null : g.group)} activeId={open}
              rowExpand={(g) => open === g.group ? (
                <div data-testid={`dash-stock-regions-${g.i}`} className="border-b border-line bg-card px-2 pb-2 ps-4 text-xs text-mute">
                  {g.by_region.length === 0
                    ? t("dash.stock.no_regions")
                    : g.by_region.map((r) => `${regionName(r.region_id)}: ${t("dash.stock.col_issued")} ${num(r.issued)}, ${t("dash.stock.col_returned")} ${num(r.returned)}`).join(" · ")}
                </div>
              ) : null}
              empty={t("dash.stock.empty")} exportName="dash-stock" noun="records" />
          </div>
          <p className="mt-2 text-xs text-mute" data-testid="dash-stock-basis">{t("dash.stock.basis", { from: q.data.from, to: q.data.to })}</p>
        </>
      )}
    </Card>
  );
}
