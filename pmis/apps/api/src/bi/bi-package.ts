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

import { createHash } from "node:crypto";
/** Test-connection fingerprint: binds datasets + secret presence (never the
 *  secret value); enabling/saving after a config change needs a fresh Test. */
export function biOdataFingerprint(datasets: string[], secretConfigured: boolean): string {
  return createHash("sha256")
    .update(`bi-odata|${[...datasets].sort().join(",")}|${secretConfigured ? "secret" : "none"}`, "utf8")
    .digest("hex");
}
