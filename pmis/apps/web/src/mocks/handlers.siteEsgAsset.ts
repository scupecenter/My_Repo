// MSW handlers of the site ESG / asset lifecycle pack (contract 0.15.10948). Like the real API: the
// settings are off by default, saving needs an admin and a reason, and while the pack is off its
// record doors answer not found.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { SITE_ESG_ASSET_SEED, type SiteEsgAssetSettings } from '@/api/contractLifecycle';
import { db, viewer, type Db } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const isAdmin = () => viewer()?.key === 'pm';
type State = { settings: SiteEsgAssetSettings; version: number; records: Record<string, Record<string, unknown>[]> };
const states = new WeakMap<Db, State>();
const S = (): State => {
  const d = db(); let s = states.get(d);
  if (!s) { s = { settings: { ...SITE_ESG_ASSET_SEED }, version: 0, records: {} }; states.set(d, s); }
  return s;
};
const KEYS = Object.keys(SITE_ESG_ASSET_SEED);
const invalid = (path: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code: 'invalid' }] });

export const siteEsgAssetHandlers = [
  http.get(`${B}/site-esg-asset/settings`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.put(`${B}/site-esg-asset/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const b = (await request.json()) as { settings?: Record<string, unknown>; reason?: string; version?: number | null };
    if (!b.settings || typeof b.settings.enabled !== 'boolean' || Object.keys(b.settings).some((k) => !KEYS.includes(k))) return invalid('/settings');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const s = S();
    if (b.version != null && b.version !== s.version) return problem(412, 'precondition_failed', 'The settings changed; reload and retry');
    s.settings = { ...SITE_ESG_ASSET_SEED, ...(b.settings as Partial<SiteEsgAssetSettings>) };
    s.version += 1;
    return HttpResponse.json({ settings: s.settings, version: s.version, updated_at: null });
  }),
  http.get(`${B}/site-esg-asset/esg`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ target_score: s.settings.esg_target_score, sites: [] });
  }),
  http.get(`${B}/site-esg-asset/assets`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      warranty_alert_days: s.settings.warranty_alert_days,
      maintenance_alert_days: s.settings.maintenance_alert_days, assets: [],
    });
  }),
  http.get(`${B}/site-esg-asset`, () => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({
      settings: s.settings,
      site_esg_assessments: s.records.site_esg_assessment ?? [],
      asset_lifecycles: s.records.asset_lifecycle ?? [],
    });
  }),
  http.post(`${B}/site-esg-asset/:kind`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const s = S();
    if (!s.settings.enabled) return problem(404, 'not_found', 'Not found');
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const kind = String(params.kind);
    if (!['site_esg_assessment', 'asset_lifecycle'].includes(kind)) return invalid('/kind');
    const b = (await request.json()) as { record?: Record<string, unknown>; reason?: string };
    if (!b.record?.code || !b.record?.title_en || !b.record?.site_ref) return invalid('/record');
    if ((b.reason ?? '').trim().length < 3) return invalid('/reason');
    const rows = (s.records[kind] ??= []);
    const at = rows.findIndex((r) => r.code === b.record!.code);
    const version = at >= 0 ? Number(rows[at]!.version ?? 1) + 1 : 1;
    const row = { id: `10948000-0000-4000-8000-${String(rows.length + 1).padStart(12, '0')}`, ...b.record, version };
    if (at >= 0) rows[at] = { ...rows[at], ...row }; else rows.push(row);
    return HttpResponse.json({ id: row.id, version });
  }),
];
