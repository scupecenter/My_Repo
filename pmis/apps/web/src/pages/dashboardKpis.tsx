import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import type { DashboardOps } from "@/api/dashboard";
import type { WidgetRegistry } from "@/api/widgetRegistry";
import { registryLabel, resolveWidgets } from "@/lib/widgetRegistry";
import { Card } from "./dashboardBits";

/**
 * DB-K and DB-X: one KPI tile per discipline (Design, Procurement, Civil, TE, Handover) plus Power and Fiber readiness.
 * A tile that counts sites counts the sites that REACHED THE LAST STAGE of the stream (stream `done`), out of the sites the stream applies to
 * (every count but `na`). It never sums weights. Read only: the figures come from the dashboard streams and the ops section already loaded.
 */
export interface StreamLike {
  code: string;
  counts: { not_due?: number; not_started?: number; in_progress?: number; done?: number; na?: number };
}

export interface KpiTile {
  key: string;
  /** sites at the last stage, or null when the tile is not a site count */
  done: number | null;
  /** sites the tile applies to */
  total: number | null;
  /** an extra line (procurement), already a number or null */
  extra?: { open_orders: number | null; receive_pct: number | null };
  /** the tile has no figure for this reader (no right to the register) */
  unavailable?: boolean;
  /** stream code for the Site Master link, or a register path */
  stream?: string;
  to?: string;
}

/** The sites a stream applies to and the sites that reached its last stage. */
export function streamSites(s: StreamLike | undefined): { done: number; total: number } | null {
  if (!s) return null;
  const c = s.counts;
  const total = (c.not_due ?? 0) + (c.not_started ?? 0) + (c.in_progress ?? 0) + (c.done ?? 0);
  return { done: c.done ?? 0, total };
}

export function kpiTiles(streams: StreamLike[], ops: DashboardOps | undefined): KpiTile[] {
  const by = new Map(streams.map((s) => [s.code, s]));
  const tile = (key: string, code: string): KpiTile => {
    const r = streamSites(by.get(code));
    return { key, stream: code, done: r?.done ?? null, total: r?.total ?? null, unavailable: !r };
  };
  const proc = ops?.procurement;
  const g = ops?.gecol_hlc;
  return [
    tile("design", "DESIGN_ACQ"),
    {
      key: "procurement",
      done: null,
      total: null,
      to: "/registers/procurement",
      unavailable: !proc || !proc.available,
      extra: { open_orders: proc?.open_total ?? null, receive_pct: proc?.materials?.receive_pct ?? null },
    },
    tile("civil", "CW"),
    tile("te", "TE"),
    tile("handover", "CLOSURE"),
    {
      key: "power",
      to: "/registers/gecol",
      done: g?.gecol?.available ? (g.gecol.powered ?? null) : null,
      total: g?.gecol?.available ? (g.gecol.in_scope ?? null) : null,
      unavailable: !g?.gecol?.available,
    },
    {
      key: "fiber",
      to: "/registers/hlc",
      done: g?.hlc?.available ? (g.hlc.in_service ?? null) : null,
      total: g?.hlc?.available ? (g.hlc.in_scope ?? null) : null,
      unavailable: !g?.hlc?.available,
    },
  ];
}

export function KpiDisciplinesCard({
  streams,
  ops,
  siteLink,
  basisNote,
  registry,
}: {
  streams: StreamLike[];
  ops: DashboardOps | undefined;
  /** the Site Master link of a stream, with the dashboard's own filters */
  siteLink: (stream: string) => string;
  basisNote?: string;
  /** ENG-26: the shared registry, when loaded; with the switch off it changes nothing */
  registry?: WidgetRegistry;
}) {
  const { t, i18n } = useTranslation();
  // ENG-26: the registry (when switched on) sets the order of the tiles; the figures and links stay the ones computed above
  const tiles = resolveWidgets(registry, "dashboard", ["tile"], kpiTiles(streams, ops), (x) => x.key);
  return (
    <Card title={t("dash.kpis.title")} testid="dash-kpis" basisNote={basisNote} aside={<span className="text-sm text-mute">{t("dash.kpis.hint")}</span>}>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        {tiles.map((x) => {
          const pct = x.done !== null && x.total ? Math.round((x.done / x.total) * 1000) / 10 : null;
          const body = (
            <>
              <span className="text-sm text-mute">{registryLabel(registry, "dashboard", x.key, i18n.language, t(`dash.kpis.${x.key}`))}</span>
              {x.unavailable ? (
                <span className="text-sm text-mute" data-testid={`dash-kpi-${x.key}-na`}>
                  {t("dash.kpis.unavailable")}
                </span>
              ) : x.extra ? (
                <>
                  <b className="text-2xl tnum" data-testid={`dash-kpi-${x.key}-value`}>
                    {x.extra.open_orders ?? "–"}
                  </b>
                  <span className="text-xs text-mute">
                    {t("dash.kpis.open_orders")}
                    {x.extra.receive_pct !== null ? ` · ${t("dash.kpis.received", { pct: x.extra.receive_pct })}` : ""}
                  </span>
                </>
              ) : (
                <>
                  <b className="text-2xl tnum" data-testid={`dash-kpi-${x.key}-value`}>
                    {pct === null ? "–" : `${pct}%`}
                  </b>
                  <span className="text-xs text-mute">{t("dash.kpis.sites_of", { done: x.done ?? 0, total: x.total ?? 0 })}</span>
                </>
              )}
            </>
          );
          const cls = "card flex h-full flex-col gap-1 p-3 hover:bg-surface";
          return (
            <li key={x.key} data-testid={`dash-kpi-${x.key}`}>
              {x.unavailable ? (
                <div className={cls}>{body}</div>
              ) : (
                <Link to={x.stream ? siteLink(x.stream) : (x.to as string)} className={cls}>
                  {body}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
