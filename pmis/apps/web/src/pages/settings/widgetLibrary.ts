import type { CustomWidget } from "@/api/customWidgets";

/**
 * R2-5: the widget library. A widget kind is a registered pairing of a measure and a chart; every kind is read by the one evaluator of the custom
 * metric widgets (GET /dashboard/custom-widgets/{code}), and its filter comes from the + Filter tree, which a saved view of the register can fill.
 * A new kind is one entry here (and its label in customWidgets.kind): the picker, the defaults and the settings dialog follow the registry.
 */
export interface WidgetKind {
  id: string;
  measure: CustomWidget["measure"];
  chart: CustomWidget["chart"];
}

export const WIDGET_KINDS: readonly WidgetKind[] = [
  { id: "count", measure: "count", chart: "none" },
  { id: "share", measure: "share", chart: "none" },
  { id: "avg_days", measure: "avg_days", chart: "none" },
  { id: "by_state_bar", measure: "count", chart: "bar" },
  { id: "by_state_donut", measure: "count", chart: "donut" },
  { id: "latest_list", measure: "count", chart: "list" },
  { id: "sla_overdue", measure: "overdue_share", chart: "none" },
  { id: "sites_map", measure: "count", chart: "map" },
];

export const kindOf = (measure: CustomWidget["measure"], chart: CustomWidget["chart"]): WidgetKind | undefined =>
  WIDGET_KINDS.find((k) => k.measure === measure && k.chart === chart);
