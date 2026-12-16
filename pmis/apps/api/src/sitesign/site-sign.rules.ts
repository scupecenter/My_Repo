/** ISDP-04 pure rules (no database): geofence distance, scan-code normalising, receipt status, Ask draft parsing. The database
 * (migration 12231) is the authority when a POD is written; these mirror it for the screen and the draft assistant. */
export function haversineM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a))) * 10) / 10;
}
export type GeofenceResult = 'inside' | 'outside' | 'no_gps';
export function geofence(lat: number | null, lon: number | null, siteLat: number | null, siteLon: number | null, radiusM: number): { result: GeofenceResult; distance_m: number | null } {
  if (lat === null || lon === null || siteLat === null || siteLon === null) return { result: 'no_gps', distance_m: null };
  const d = haversineM(lat, lon, siteLat, siteLon);
  return { result: d > radiusM ? 'outside' : 'inside', distance_m: d };
}
/** A scanned barcode/QR payload: a bare item code, or a URL/text carrying ?item=CODE or item:CODE. Returns the code or null. */
export function scanItemCode(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const m = s.match(/[?&]item=([A-Za-z0-9_-]+)/) ?? s.match(/item[:=]\s*([A-Za-z0-9_-]+)/i);
  const code = (m ? m[1]! : s).trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{1,60}$/.test(code) ? code : null;
}
export type SiteSignStatus = 'signed' | 'partial' | 'discrepancy';
export function receiptStatus(lines: { expected_qty: number; received_qty: number; damaged_qty?: number; condition?: string | null }[]): SiteSignStatus {
  if (lines.some((l) => l.received_qty > l.expected_qty || (l.damaged_qty ?? 0) > 0 || l.condition === 'damaged' || l.condition === 'faulty')) return 'discrepancy';
  if (lines.some((l) => l.received_qty < l.expected_qty)) return 'partial';
  return 'signed';
}
/** BOQ match of one line: cumulative site receipt (before + this) against the contract quantity. No BOQ line is recorded, not refused. */
export type BoqMatch = 'matched' | 'over' | 'no_boq' | 'not_checked';
export function boqMatch(boqQty: number | null, receivedBefore: number, receivedNow: number, check = true): BoqMatch {
  if (!check) return 'not_checked';
  if (boqQty === null) return 'no_boq';
  return receivedBefore + receivedNow > boqQty ? 'over' : 'matched';
}
/** Explicit claim kind auto-opened from a signing difference; null when the POD is clean. */
export function claimKind(d: { short: number; damaged: number; over: number; boqOver: boolean }): 'short' | 'damaged' | 'over' | 'boq_over' | null {
  if (d.boqOver) return 'boq_over';
  if (d.damaged > 0) return 'damaged';
  if (d.over > 0) return 'over';
  if (d.short > 0) return 'short';
  return null;
}
/** AI/Ask draft: turn a spoken/typed sentence into a signing draft. It never writes; the user reviews and signs on the screen. */
export function askDraft(text: string): { intent: 'site_sign'; dn_no: string | null; signer_name: string | null; packaging_condition: string | null; needs: string[] } {
  const dn = text.match(/\b(?:DN|POD)[-\s]?([A-Za-z0-9-]{2,40})/i);
  const signer = text.match(/(?:signed by|signer|استلمها|المستلم)\s*[:：]?\s*([^\d,.;]{2,60})/i);
  const packaging = /damaged|تالف|متضرر/i.test(text) ? 'damaged' : /opened|مفتوح/i.test(text) ? 'opened' : /wet|مبلل/i.test(text) ? 'wet' : /good|سليم/i.test(text) ? 'good' : null;
  const needs: string[] = [];
  if (!dn) needs.push('dn_no');
  if (!signer) needs.push('signer_name');
  needs.push('lines', 'signature');
  return { intent: 'site_sign', dn_no: dn ? `DN-${dn[1]!.toUpperCase()}` : null, signer_name: signer ? signer[1]!.trim() : null, packaging_condition: packaging, needs };
}
