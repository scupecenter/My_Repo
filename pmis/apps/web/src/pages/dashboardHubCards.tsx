import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useAlertsStrip, type DashboardOps } from "@/api/dashboard";
import { usePortfolioSettings } from "@/api/dashboardSettings";
import { usePortfolioRollup } from "@/api/portfolio";
import { Card } from "./dashboardBits";
import { CountUp } from "@/components/CountUp";

type Ops = DashboardOps | undefined;
type Tile = { key: string; label: string; value: string; raw?: number | null; fmt?: (v: number) => string; sub?: string; to: string; hint: string };

/**
 * FINAL-D1: hub tiles. One tile per hub, read from the numbers GET /dashboard/ops already returns (no new endpoint, no new query): a tile shows only
 * when that part of the answer is available to the caller, so the card never invents a number and never widens what a person sees. Each tile opens its hub.
 * The warranty and DLP tile reads the expiry radar (the same alerts strip answer); it shows when that register has dates to watch.
 */
export function HubCardsCard({ ops }: { ops: Ops }) {
  const { t } = useTranslation();
  const strip = useAlertsStrip(!!ops);
  // N-133 (0.15.2003): the portfolio tile shows only while an admin turned the setting on; it opens the portfolio screen.
  const portfolioOn = usePortfolioSettings().data?.enabled === true;
  const portfolio = usePortfolioRollup(portfolioOn && !!ops);
  if (!ops) return null;
  const tiles: Tile[] = [];
  const n = (v: number | null | undefined) => (v == null ? "–" : String(v));
  if (ops.approvals.available)
    tiles.push({ key: "work", label: t("dash.hub.work"), value: n(ops.approvals.total), raw: ops.approvals.total, fmt: (v) => n(Math.round(v)), sub: t("dash.hub.work_sub"), to: "/inbox", hint: t("dash.hub.work_hint") });
  if (ops.warehouse_pending.available)
    tiles.push({ key: "stock", label: t("dash.hub.stock"), value: n(ops.warehouse_pending.pending), raw: ops.warehouse_pending.pending, fmt: (v) => n(Math.round(v)), sub: t("dash.hub.stock_sub"), to: "/warehouse", hint: t("dash.hub.stock_hint") });
  if (ops.quality.available) {
    tiles.push({ key: "ncr", label: t("dash.hub.ncr"), value: n(ops.quality.ncrs?.open), raw: ops.quality.ncrs?.open ?? null, fmt: (v) => n(Math.round(v)), sub: t("dash.hub.ncr_sub", { n: n(ops.quality.snags?.open) }), to: "/registers/quality_inspections", hint: t("dash.hub.ncr_hint") });
    tiles.push({ key: "pass", label: t("dash.hub.pass"), value: ops.quality.first_pass_pct == null ? "–" : `${ops.quality.first_pass_pct}%`, raw: ops.quality.first_pass_pct ?? null, fmt: (v) => `${Math.round(v * 10) / 10}%`, sub: t("dash.hub.pass_sub"), to: "/registers/quality_inspections", hint: t("dash.hub.pass_hint") });
  }
  if (ops.permits_hse.available)
    tiles.push({ key: "safety", label: t("dash.hub.safety"), value: n(ops.permits_hse.stop_work_active), raw: ops.permits_hse.stop_work_active, fmt: (v) => n(Math.round(v)), sub: t("dash.hub.safety_sub", { n: n(ops.permits_hse.expired) }), to: "/registers/permits_hse", hint: t("dash.hub.safety_hint") });
  if (ops.compare.available && ops.compare.contractors) {
    const c = ops.compare.contractors;
    tiles.push({ key: "contractors", label: t("dash.hub.contractors"), value: String(c.filter((x) => x.snags_overdue > 0).length), raw: c.filter((x) => x.snags_overdue > 0).length, fmt: (v) => String(Math.round(v)), sub: t("dash.hub.contractors_sub", { n: c.length }), to: "/companies?tab=ranking", hint: t("dash.hub.contractors_hint") });
  }
  if (ops.finance.available && ops.finance.advances)
    tiles.push({ key: "finance", label: t("dash.hub.finance"), value: String(ops.finance.advances.open), raw: ops.finance.advances.open, fmt: (v) => String(Math.round(v)), sub: t("dash.hub.finance_sub", { n: ops.finance.advances.total }), to: "/finance-hub", hint: t("dash.hub.finance_hint") });
  const w = strip.data?.expiries.find((e) => e.register_key === "warranty_dlp");
  if (w)
    tiles.push({ key: "warranty", label: t("dash.hub.warranty"), value: String(w.expired + w.soon), sub: t("dash.hub.warranty_sub", { expired: w.expired, soon: w.soon, days: w.lead_days }), to: "/registers/warranty_dlp", hint: t("dash.hub.warranty_hint") });
  if (portfolioOn && portfolio.data)
    tiles.push({ key: "portfolio", label: t("dash.hub.portfolio"), value: String(portfolio.data.projects.length), sub: t("dash.hub.portfolio_sub"), to: "/portfolio", hint: t("dash.hub.portfolio_hint") });
  return (
    <Card title={t("dash.hub.title")} testid="dash-hub-cards" className="print:break-inside-avoid">
      <p className="mb-3 text-sm text-mute" title={t("dash.hub.hint")}>{t("dash.hub.hint")}</p>
      {tiles.length === 0 ? (
        <p className="text-mute" data-testid="dash-hub-none">{t("dash.hub.none")}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {tiles.map((x) => (
            <li key={x.key}>
              <Link to={x.to} title={x.hint} className="block rounded border border-line p-3 hover:bg-hover" data-testid={`dash-hub-${x.key}`}>
                <div className="text-sm text-mute">{x.label}</div>
                <div className="text-2xl font-bold tnum">{x.raw === undefined ? x.value : <CountUp value={x.raw} format={x.fmt} />}</div>
                {x.sub && <div className="text-xs text-mute">{x.sub}</div>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
