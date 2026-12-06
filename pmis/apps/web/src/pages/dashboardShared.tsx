/* N-025/N-055: split out of Dashboard.tsx as a pure move; behaviour unchanged. */
import type { TFunction } from "i18next";
import type { Dashboard as Dash } from "@/api/dashboard";

export type DashMilestone = Dash["pipeline"]["nodes"][number];
export const STATUSES = [
  "not_started",
  "in_progress",
  "on_hold",
  "completed",
  "cancelled",
] as const;
export const STATUS_TONE: Record<string, string> = {
  completed: "bg-doneBg text-doneInk",
  in_progress: "bg-openBg text-openInk",
  on_hold: "bg-waitBg text-waitInk",
  not_started: "bg-lockBg text-lockInk",
  cancelled: "bg-lateBg text-lateInk",
};
export const BAND_TONE: Record<string, string> = {
  green: "bg-doneBg text-doneInk",
  amber: "bg-waitBg text-waitInk",
  red: "bg-lateBg text-lateInk",
};
export const FONT = "Cairo, system-ui, sans-serif";


export const BAND_CELL: Record<string, string> = {
  low: "bg-doneBg text-doneInk",
  medium: "bg-waitBg text-waitInk",
  high: "bg-lateBg text-lateInk",
  critical: "bg-lateBg text-lateInk font-bold",
};

/** F13 (owner decisions 2026-11-15): the sections added to the dashboard. Read only; each figure links to the grid it counts. */
/** F20 (contract 0.15.24): the counters, coloured by the saved KPI thresholds (dashboard settings). */
export const COUNTER_TONE: Record<string, string> = {
  green: "bg-doneBg text-doneInk",
  amber: "bg-waitBg text-waitInk",
  red: "bg-lateBg text-lateInk",
  none: "text-mute",
};

export const DASH_VIEW_EMPTY = { region_id: "", cluster_code: "", scenario: "", project_phase: "", stream: "", view: "" };

export const REGION_HEALTH_TONE: Record<string, string> = { on_track: "bg-openBg text-openInk", at_risk: "bg-waitBg text-waitInk", off_track: "bg-lateBg text-lateInk" };

export type DashStream = NonNullable<Dash["streams"]["items"][number]["counts"]>;
export type DelayItem = Dash["delay"]["items"][number];

/** A delay row in words: the period's party (or its named external party); unattributed days with their suggested party (Q7) or a data gap (Q181). */
export function delayName(t: TFunction, r: DelayItem): string {
  if (r.kind === "unattributed") {
    if (r.data_gap) return t("dash.delay.data_gap");
    const sug = r.suggested_party;
    if (!sug) return t("dash.delay.unattributed");
    const name =
      sug.kind === "default_type"
        ? t(`dash.delay.type.${sug.name}`, { defaultValue: sug.name })
        : sug.name;
    return `${t("dash.delay.unattributed")} (${t("dash.delay.suggested", { name })})`;
  }
  if (r.kind === "unassigned") return t("dash.delay.unassigned");
  if (r.kind === "default_type")
    return t(`dash.delay.type.${r.party}`, { defaultValue: r.party });
  if (r.kind === "period" && !r.external_party_id && r.period_party)
    return t(`dash.delay.period.${r.period_party}`, { defaultValue: r.party });
  return r.party;
}

