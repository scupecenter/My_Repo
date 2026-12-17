/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import type { ReactNode } from "react";
import type { DashCtx } from "./dashboardCtx";
import { CustomWidgetCard } from "./dashboardCustomWidget";
import { PinnedCardsCard } from "./dashboardCardPins";
import { card_site_map, card_f13, card_ops_procurement, card_pinned_views, card_ops_scurve, card_ops_permits_hse, card_ops_gecol_hlc, card_ops_contractors, card_ops_quality, card_ops_approvals, card_ops_finance, card_activity_calendar, card_ops_compare, card_ops_phase, card_ops_invoices, card_ops_warehouse, card_ops_stale, card_ops_changes, card_headline, card_pipeline, card_health_ps } from "./dashboardCards1";
import { card_hub_cards, card_kpi_disciplines, card_warehouse_stock, card_ps_detail, card_streams, card_sla, card_gates_issues_delay } from "./dashboardCards2";
import { card_counters, card_goals, card_regions, card_region_health } from "./dashboardCards3";
import { EhsPtwCard } from "./dashboardEhsPtw";
import { AttendanceCard } from "./dashboardAttendance";

/** The dashboard cards by code, in the order the screen lists them. */
export function dashboardCards(c: DashCtx): Record<string, ReactNode> {
  const { dashSettings, i18n } = c;
  return {
              // 0.15.594: custom metric widgets, one block per card of the catalogue whose code is custom_<n>
              ...Object.fromEntries(
                (dashSettings.data?.catalogue.cards ?? [])
                  .filter((c) => c.code.startsWith("custom_"))
                  .map((c) => [c.code, <CustomWidgetCard key={c.code} code={c.code} title={(i18n.language === "ar" && c.label_ar) || c.label_en} />]),
              ),
    site_map: card_site_map(c),
    f13: card_f13(c),
    ops_procurement: card_ops_procurement(c),
    pinned_views: card_pinned_views(c),
    pinned_cards: (
      <>
        {/* pin proposal item 6: the caller's pinned dashboard cards, ordered and unpinned here */}
        <PinnedCardsCard />
      </>
    ),
    ops_scurve: card_ops_scurve(c),
    ops_permits_hse: card_ops_permits_hse(c),
    ehs_ptw: (
      <>
        {/* 0.15.4136 (ISDP-06): live Permit to Work, certificates and PPE figures in the caller's scope */}
        <EhsPtwCard />
      </>
    ),
    ops_gecol_hlc: card_ops_gecol_hlc(c),
    ops_contractors: card_ops_contractors(c),
    ops_quality: card_ops_quality(c),
    ops_approvals: card_ops_approvals(c),
    ops_finance: card_ops_finance(c),
    activity_calendar: card_activity_calendar(c),
    ops_compare: card_ops_compare(c),
    attendance: <AttendanceCard />,
    hub_cards: card_hub_cards(c),
    kpi_disciplines: card_kpi_disciplines(c),
    warehouse_stock: card_warehouse_stock(c),
    ops_phase: card_ops_phase(c),
    ops_invoices: card_ops_invoices(c),
    ops_warehouse: card_ops_warehouse(c),
    ops_stale: card_ops_stale(c),
    ops_changes: card_ops_changes(c),
    headline: card_headline(c),
    pipeline: card_pipeline(c),
    health_ps: card_health_ps(c),
    ps_detail: card_ps_detail(c),
    streams: card_streams(c),
    sla: card_sla(c),
    gates_issues_delay: card_gates_issues_delay(c),
    counters: card_counters(c),
    goals: card_goals(c),
    regions: card_regions(c),
    region_health: card_region_health(c),
  };
}
