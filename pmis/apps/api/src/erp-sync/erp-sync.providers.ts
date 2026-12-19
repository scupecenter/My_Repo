/** FT-34 (0.15.12316): the ERP REST read and the one shape the mirror stores. Pure functions, no I/O, so the tests need no network. */

export interface ErpItem {
  item_code: string;
  name: string;
  unit: string | null;
  quantity_on_hand: number | null;
  erp_updated_at: string;
}

/** The items URL of one fetch. The base URL is the one the admin entered in Settings > External integrations; only https is allowed. */
export function erpItemsUrl(baseUrl: string, maxItems: number): string | null {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `https://${u.host}${path}/api/v1/items?limit=${maxItems}`;
}

export type ErpDirection = "two_way" | "inbound" | "outbound";
export type ErpConflictPolicy = "manual" | "external_wins" | "local_wins";

/** The saved direction, applied: an unset or unknown value keeps the original one-way inbound mirror. */
export function erpDirection(v: unknown): ErpDirection {
  return v === "two_way" || v === "outbound" ? v : "inbound";
}

/** The saved conflict policy, applied: an unset or unknown value keeps the original overwrite (external wins). */
export function erpConflictPolicy(v: unknown): ErpConflictPolicy {
  return v === "manual" || v === "local_wins" ? v : "external_wins";
}

/** The saved push path, applied: only a plain absolute path is honoured, anything else falls back to /sync. */
export function erpPushPath(v: unknown): string {
  return typeof v === "string" && /^\/[A-Za-z0-9/_-]{0,200}$/.test(v.trim()) ? v.trim() : "/sync";
}

/**
 * Whether one sync run may touch the ERP at all. Deactivation stops sync for real: a manual run
 * while the integration is off fails closed exactly like the scheduled tick, and a missing base
 * URL or secret never runs. The connection test is separate and stays available while off, so an
 * admin can prove the entered values before enabling.
 */
export function erpRunAllowed(enabled: boolean, baseUrl: string | null, secret: string | null): boolean {
  return enabled && Boolean(baseUrl) && Boolean(secret);
}

export function erpAllowsInbound(d: ErpDirection): boolean {
  return d !== "outbound";
}

export function erpAllowsOutbound(d: ErpDirection): boolean {
  return d !== "inbound";
}

/** The outbound push URL: the admin-entered base plus the saved push path. Https only, like the read. */
export function erpPushUrl(baseUrl: string, pushPath: unknown): string | null {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  const path = u.pathname.replace(/\/+$/, "");
  return `https://${u.host}${path}${erpPushPath(pushPath)}`;
}

/** The outbound push body: the mirror state after the conflict policy was applied, never the raw fetch. */
export function erpPushPayload(items: ErpItem[], companyCode: string | null): Record<string, unknown> {
  return { system: "erp", company_code: companyCode, items };
}

/** The Bearer header of the ERP REST read. */
export function erpAuthHeader(token: string): string {
  return `Bearer ${token}`;
}

/** One ERP items page to the mirror rows. Accepts a bare array or `{ items: [...] }`; anything not an item with a code and a name is skipped. */
export function parseErpItems(j: unknown): ErpItem[] {
  const list = Array.isArray(j) ? j : typeof j === "object" && j !== null && Array.isArray((j as { items?: unknown }).items) ? (j as { items: unknown[] }).items : null;
  if (!list) return [];
  const out: ErpItem[] = [];
  for (const it of list) {
    if (typeof it !== "object" || it === null) continue;
    const f = it as { code?: unknown; item_code?: unknown; name?: unknown; unit?: unknown; uom?: unknown; quantity?: unknown; quantity_on_hand?: unknown; updated_at?: unknown; modified?: unknown };
    const code = typeof f.item_code === "string" ? f.item_code : typeof f.code === "string" ? f.code : null;
    const updated = typeof f.updated_at === "string" ? f.updated_at : typeof f.modified === "string" ? f.modified : null;
    if (!code || typeof f.name !== "string" || f.name === "" || !updated) continue;
    const qty = typeof f.quantity_on_hand === "number" ? f.quantity_on_hand : typeof f.quantity === "number" ? f.quantity : null;
    out.push({
      item_code: code.slice(0, 60),
      name: f.name.slice(0, 500),
      unit: (typeof f.unit === "string" ? f.unit : typeof f.uom === "string" ? f.uom : "").slice(0, 40) || null,
      quantity_on_hand: qty,
      erp_updated_at: updated,
    });
  }
  return out;
}
