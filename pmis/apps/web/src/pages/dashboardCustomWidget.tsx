import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { tilesOn, useMapSettings } from "@/api/mapSettings";
import type { SiteMapItem } from "@/api/dashboard";
import { ChartView } from "@/components/ChartView";
import { TileMap } from "@/components/TileMap";
import type { MapMark } from "@/lib/siteMap";
import { useCustomWidgetValue } from "@/api/customWidgets";
import { QueryFallback } from "@/components/States";
import { Card } from "./dashboardBits";

/** One custom metric widget (contract 0.15.594): a number (count, share or average days) and, if chosen, a bar or donut by state (the shared ChartView of the register chart mode, no second chart code), a list or a map. Read only. */
export function CustomWidgetCard({ code, title }: { code: string; title: string }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const mapCfg = useMapSettings();
  const [viewKey] = useState(0);
  const q = useCustomWidgetValue(code);
  const v = q.data;
  return (
    <Card title={title} testid={`dash-custom-${code}`} className="print:break-inside-avoid">
      {!v ? (
        <QueryFallback queries={[q]} testid={`dash-custom-${code}-loading`} />
      ) : !v.available ? (
        <p className="text-sm text-mute" data-testid={`dash-custom-${code}-na`}>{t(`dash.custom.na.${v.reason ?? "register_unavailable"}`)}</p>
      ) : (
        <div className="space-y-3">
          <p title={t(`dash.custom.hint.${v.measure}`)}>
            <b className="tnum text-3xl" data-testid={`dash-custom-${code}-value`}>
              {v.value === null ? "-" : v.unit === "pct" ? `${v.value}%` : v.value}
            </b>
            {v.unit === "days" && v.value !== null && <span className="ms-1 text-sm text-mute">{t("dash.custom.days")}</span>}
          </p>
          <p className="text-xs text-mute">{t("dash.custom.of", { matching: v.matching, total: v.total })}</p>
          {(v.chart === "bar" || v.chart === "donut") && (
            <ChartView testid={`dash-custom-${code}-chart`} kind={v.chart === "donut" ? "pie" : "bar"} label={t("dash.custom.by_state")}
              slices={v.by_state.map((x) => ({ key: x.state, label: x.state, value: x.count }))} />
          )}
          {v.chart === "list" && (
            <ul className="space-y-1 text-sm" data-testid={`dash-custom-${code}-rows`}>
              {(v.rows ?? []).length === 0 && <li className="text-mute">{t("dash.custom.no_rows")}</li>}
              {(v.rows ?? []).map((x) => (
                <li key={x.entity_id} className="flex items-center gap-2"><b className="mono">{x.site_code ?? "-"}</b><span className="chip">{x.state}</span><span className="text-mute">{x.updated_at.slice(0, 10)}</span></li>
              ))}
            </ul>
          )}
          {v.chart === "list" && v.chart !== "list" && (
            <ul className="space-y-1 text-sm" data-testid={`dash-custom-${code}-rows`}>
              {(v.rows ?? []).length === 0 && <li className="text-mute">{t("dash.custom.no_rows")}</li>}
              {(v.rows ?? []).map((x) => (
                <li key={x.entity_id} className="flex items-center gap-2"><b className="mono">{x.site_code ?? "-"}</b><span className="chip">{x.state}</span><span className="text-mute">{x.updated_at.slice(0, 10)}</span></li>
              ))}
            </ul>
          )}
          {v.chart === "map" && (tilesOn(mapCfg) ? (
            <div className="overflow-hidden rounded border border-line" data-testid={`dash-custom-${code}-map`}>
              <TileMap marks={(v.points ?? []).map((p): MapMark => ({ site: { id: p.site_id, site_code: p.site_code, latitude: p.latitude, longitude: p.longitude, has_coordinates: true, late: false } as unknown as SiteMapItem, light: "idle", category: "", colour: "var(--accent)", pulse: false }))}
                cfg={mapCfg} height={240} label={t("dash.custom.map_label")} resetKey={viewKey} tip={(m) => m.site.site_code} onOpen={(id) => nav(`/sites/${id}`)} testid={`dash-custom-${code}-tilemap`} />
            </div>
          ) : (
            <div className="space-y-1" data-testid={`dash-custom-${code}-points`}>
              <p className="text-xs text-mute">{t("dash.custom.map_off")}</p>
              <ul className="flex flex-wrap gap-2">
                {(v.points ?? []).map((p) => <li key={p.site_id}><button type="button" className="chip mono" onClick={() => nav(`/sites/${p.site_id}`)}>{p.site_code} <b className="tnum">{p.count}</b></button></li>)}
              </ul>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
