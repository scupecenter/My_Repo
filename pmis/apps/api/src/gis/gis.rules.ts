/**
 * ISDP-08 (migration 12308): pure GIS rules over the merged map/geofence data.
 * No map engine here: TileMap/SiteMap draw, RoutePlanner plans a visit day, and these
 * helpers only order stops, judge a geofence and shape an AI draft for human review.
 */
import { isSafeLink } from '../common/safe-link';

export interface GisPoint { lat: number; lon: number }
export interface GisStop extends GisPoint {
  id: string;
  site_code: string;
  name: string;
  open_tasks?: number;
  late_tasks?: number;
}

const rad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance in metres (the same haversine the database door applies). */
function distanceM(a: GisPoint, b: GisPoint): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(h));
}

export type GeofenceStatus = 'inside' | 'outside' | 'unknown';

/** Inside/outside the site geofence; unknown when the site has no registered coordinates. */
export function geofenceStatus(site: GisPoint | null, at: GisPoint, radiusM: number): { status: GeofenceStatus; distance_m: number | null } {
  if (!site) return { status: 'unknown', distance_m: null };
  const d = distanceM(site, at);
  return { status: d <= radiusM ? 'inside' : 'outside', distance_m: Math.round(d * 100) / 100 };
}

/**
 * Navigation order for a field day: nearest neighbour from the start point, late sites
 * first when distances are within 10% (a late site next door beats a nearer calm one).
 * Deterministic: ties break by site_code, so the same input always plans the same route.
 */
export function orderStops(start: GisPoint, stops: GisStop[], maxStops: number): (GisStop & { leg_m: number; total_m: number })[] {
  const left = [...stops].slice(0, Math.max(0, maxStops) + stops.length);
  const out: (GisStop & { leg_m: number; total_m: number })[] = [];
  let at = start;
  let total = 0;
  while (left.length > 0 && out.length < maxStops) {
    let best = 0;
    let bestScore = Number.POSITIVE_INFINITY;
    let bestDist = 0;
    left.forEach((s, i) => {
      const d = distanceM(at, s);
      const score = (s.late_tasks ?? 0) > 0 ? d * 0.9 : d;
      if (score < bestScore || (score === bestScore && s.site_code < left[best]!.site_code)) {
        best = i; bestScore = score; bestDist = d;
      }
    });
    const [next] = left.splice(best, 1);
    total += bestDist;
    out.push({ ...next!, leg_m: Math.round(bestDist), total_m: Math.round(total) });
    at = next!;
  }
  return out;
}

/**
 * The external navigation link, only from the admin route-link template ({points}); empty when unset.
 * TEST2-20 (FE08): the template is a stored setting rendered as an href, so only an https template
 * is honoured; a javascript:/data:/protocol-relative template yields no link at all.
 */
export function navigationLink(template: string, stops: GisPoint[]): string {
  if (!template || !template.includes('{points}') || stops.length === 0) return '';
  if (!template.startsWith('https://') || !isSafeLink(template.replaceAll('{points}', '0,0'))) return '';
  const points = stops.map((s) => `${s.lat},${s.lon}`).join('/');
  return template.replace('{points}', points);
}

/** One CSV cell: spreadsheet formula injection is neutralised first (a leading
 * = + - @, also after blanks/tabs, becomes text with a leading apostrophe),
 * then the usual quoting. Numbers and ordinary text pass through unchanged. */
function gisCsvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  const safe = typeof v === 'string' && /^\s*[=+\-@]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The GIS report as CSV (Report Center export): header from the first row. */
export function gisCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return 'project_code,network_code,site_code\n';
  const cols = Object.keys(rows[0]!);
  return [cols.map(gisCsvCell).join(','), ...rows.map((r) => cols.map((c) => gisCsvCell(r[c])).join(','))].join('\n') + '\n';
}

export interface GisSummary {
  networks: number;
  assigned_sites: number;
  unassigned_sites: number;
  sites_without_coordinates: number;
  open_tasks: number;
  late_tasks: number;
  field_pending: number;
  field_outside_geofence: number;
}

/**
 * The AI/Ask draft: a deterministic reading of the live summary, stored as a draft for a
 * human to approve or reject. It proposes, it never applies, sends or approves anything.
 */
export function buildAiDraft(prompt: string, summary: GisSummary, provider: string) {
  const findings: string[] = [];
  if (summary.unassigned_sites > 0) findings.push(`${summary.unassigned_sites} active site(s) are in no GIS network yet.`);
  if (summary.sites_without_coordinates > 0) findings.push(`${summary.sites_without_coordinates} site(s) have no coordinates and cannot be drawn or geofenced.`);
  if (summary.late_tasks > 0) findings.push(`${summary.late_tasks} late task(s) sit on mapped sites; plan navigation to those sites first.`);
  if (summary.field_outside_geofence > 0) findings.push(`${summary.field_outside_geofence} field collection(s) were taken outside the site geofence and need review.`);
  if (summary.field_pending > 0) findings.push(`${summary.field_pending} field collection(s) wait for review.`);
  if (findings.length === 0) findings.push('No GIS gap is visible in the current summary.');
  return {
    kind: 'gis_network_review',
    provider,
    prompt,
    summary,
    findings,
    proposed_actions: findings.map((f) => ({ action: 'review', detail: f, requires_human_approval: true })),
    applied: false,
  };
}
