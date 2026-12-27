/** BI/Power BI/OData connector package (tab 3, OFF by default). One template
 *  per BI tool, field mapping + conflict policy, native OData pagination
 *  followed to the end, deliveries on the one automation_event_outbox. */
export const BI_PACKAGE = {
  key: "bi_odata", tab: 3, tabKey: "data", settingsKey: "integrations.bi_odata",
  reportKey: "connector_bi_odata", outbox: "automation_event_outbox",
  direction: "outbound", conflictPolicy: "manual", fieldMapping: true,
  defaultEnabled: false, secret: "sealed", secretAad: "bi.odata",
  testConnection: "fingerprint", mobile: "executive",
  labelEn: "BI / Power BI / OData", labelAr: "ذكاء الأعمال وPower BI وOData",
} as const;

export interface BiToolTemplate {
  tool: string; labelEn: string; labelAr: string; protocol: string;
  auth: string; pagination: string; pageParam: string; pageSizeParam: string;
}
export const BI_TOOL_TEMPLATES: BiToolTemplate[] = [
  { tool: "power_bi", labelEn: "Microsoft Power BI", labelAr: "مايكروسوفت Power BI", protocol: "odata_v4", auth: "bearer_token", pagination: "odata_next_link", pageParam: "$skiptoken", pageSizeParam: "$top" },
  { tool: "tableau", labelEn: "Tableau", labelAr: "تابلو", protocol: "odata_v4", auth: "bearer_token", pagination: "odata_next_link", pageParam: "$skiptoken", pageSizeParam: "$top" },
  { tool: "qlik", labelEn: "Qlik Sense", labelAr: "كليك سينس", protocol: "odata_v4", auth: "api_key", pagination: "offset", pageParam: "$skip", pageSizeParam: "$top" },
  { tool: "looker", labelEn: "Looker", labelAr: "لوكر", protocol: "odata_v4", auth: "bearer_token", pagination: "offset", pageParam: "$skip", pageSizeParam: "$top" },
  { tool: "excel", labelEn: "Microsoft Excel", labelAr: "مايكروسوفت إكسل", protocol: "odata_v4", auth: "basic", pagination: "odata_next_link", pageParam: "$skiptoken", pageSizeParam: "$top" },
  { tool: "generic_odata", labelEn: "Generic OData v4", labelAr: "OData v4 عام", protocol: "odata_v4", auth: "bearer_token", pagination: "odata_next_link", pageParam: "$skiptoken", pageSizeParam: "$top" },
];

/** Next OData page URL from @odata.nextLink; null ends the follow (no row cap). */
export function biNextPage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const link = (payload as Record<string, unknown>)["@odata.nextLink"];
  return typeof link === "string" && link.startsWith("https://") ? link : null;
}

/** Field mapping: rename dataset columns per admin map; unmapped keep name. */
export function biMapRow(
  row: Record<string, unknown>, fieldMap: Record<string, string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[fieldMap[k] ?? k] = v;
  return out;
}

export type BiConflictPolicy = "manual" | "external_wins" | "local_wins";

/** Resolve the admin field map against one dataset's columns. A rename whose
 *  target collides with another column (or another rename) is a conflict:
 *  manual/local_wins keep the original names for the colliding rename,
 *  external_wins lets the first rename take the target. Deterministic. */
export function biResolveMapping(
  columns: string[], fieldMap: Record<string, string>, policy: BiConflictPolicy,
): { effective: Record<string, string>; conflicts: string[]; shadowed: string[] } {
  const effective: Record<string, string> = {};
  const conflicts: string[] = [];
  const taken = new Set(columns);
  const shadowed: string[] = [];
  for (const col of columns) {
    const target = fieldMap[col];
    if (!target || target === col) continue;
    const collides = taken.has(target) && target !== col
      || Object.values(effective).includes(target);
    if (collides && policy !== "external_wins") {
      if (!conflicts.includes(target)) conflicts.push(target);
      continue;
    }
    if (collides && !conflicts.includes(target)) conflicts.push(target);
    if (collides && columns.includes(target) && !shadowed.includes(target)) shadowed.push(target);
    effective[col] = target;
  }
  return { effective, conflicts, shadowed };
}

/** Canonical delivery/mapping config string the Test fingerprint binds. */
export function biConfigCanonical(cfg: {
  field_map?: Record<string, string> | null; conflict_policy?: string | null; push_url?: string | null;
}): string {
  const map = cfg.field_map ?? {};
  const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({
    field_map: sorted,
    conflict_policy: cfg.conflict_policy ?? "manual",
    push_url: cfg.push_url ?? null,
  });
}

import { createHash } from "node:crypto";
/** Test-connection fingerprint: binds datasets + the sealed secret's own
 *  fingerprint (never the secret value) + mapping/conflict/push config;
 *  enabling/saving after any change needs a fresh Test of exactly this. */
export function biOdataFingerprint(
  datasets: string[], secretFingerprint: string | null, configCanonical = "",
): string {
  return createHash("sha256")
    .update(`bi-odata|${[...datasets].sort().join(",")}|${secretFingerprint ?? "none"}|${configCanonical}`, "utf8")
    .digest("hex");
}
