/* N-025/N-055: cards added on main after the split was cut (merged into the registry; behaviour as on main). */
import { type ReactNode } from "react";
import type { DashCtx } from "./dashboardCtx";
import { PinnedCardsCard } from "./dashboardCardPins";
import { ActivityCalendarCard } from "./dashboardActivity";
import { HubCardsCard } from "./dashboardHubCards";
import { KpiDisciplinesCard } from "./dashboardKpis";
import { WarehouseStockCard } from "./dashboardStock";
import { OpsInvoicesCard, OpsStaleCard, OpsWarehouseCard } from "./dashboardL4";
import { EhsPtwCard } from "./dashboardEhsPtw";
import { AttendanceCard } from "./dashboardAttendance";

export function card_pinned_cards(_c: DashCtx): ReactNode {
  return (
    <>
      {/* pin proposal item 6: the caller's pinned dashboard cards, ordered and unpinned here */}
      <PinnedCardsCard />
    </>
  );
}

export function card_activity_calendar(_c: DashCtx): ReactNode {
  return <ActivityCalendarCard />;
}

export function card_hub_cards(c: DashCtx): ReactNode {
  const { ops } = c;
  return <HubCardsCard ops={ops.data} />;
}

export function card_kpi_disciplines(c: DashCtx): ReactNode {
  const { d, ops, sites, basisNote } = c;
  return (
    <>
      {/* DB-K, DB-X: one tile per discipline, counted in sites that reached the last stage of the stream */}
      <KpiDisciplinesCard
        streams={d.streams.items}
        ops={ops.data}
        siteLink={(stream) => sites({ stream })}
        basisNote={basisNote("headline")}
      />
    </>
  );
}

export function card_warehouse_stock(_c: DashCtx): ReactNode {
  return (
    <>
      {/* 0.15.593: received, issued, returned, on hand and available per item group */}
      <WarehouseStockCard />
    </>
  );
}

export function card_ehs_ptw(_c: DashCtx): ReactNode {
  return (
    <>
      {/* 0.15.4136 (ISDP-06): live Permit to Work, certificates and PPE figures in the caller's scope */}
      <EhsPtwCard />
    </>
  );
}

export function card_attendance(_c: DashCtx): ReactNode {
  return <AttendanceCard />;
}

export function card_ops_invoices(c: DashCtx): ReactNode {
  const { ops, opsCompare } = c;
  return <OpsInvoicesCard ops={ops.data} compare={opsCompare} />;
}

export function card_ops_warehouse(c: DashCtx): ReactNode {
  const { ops, opsCompare } = c;
  return <OpsWarehouseCard ops={ops.data} compare={opsCompare} />;
}

export function card_ops_stale(c: DashCtx): ReactNode {
  const { ops, opsCompare } = c;
  return <OpsStaleCard ops={ops.data} compare={opsCompare} />;
}
