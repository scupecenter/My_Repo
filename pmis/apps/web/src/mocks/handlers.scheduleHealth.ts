import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import type { SiteRollupEntry } from '@/api/siteRollups';
import { viewer } from './db';
import { guard, problem } from './handlers';

/** Migration 9534 (B12): schedule-health thresholds and the site rollup cards catalogue. Synthetic: owner defaults; one rollup entry. */
let thresholds = { bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90, card_enabled: false };
let thVersion = 1;
const SEED: SiteRollupEntry[] = [
  { key: 'snag_count', register_key: 'issues', label_en: 'Open issues', label_ar: 'المسائل المفتوحة', kind: 'count' },
];
let entries: SiteRollupEntry[] = SEED.map((e) => ({ ...e }));
let ruVersion = 1;
export const resetScheduleHealth = () => {
  thresholds = { bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90, card_enabled: false };
  thVersion = 1;
  entries = SEED.map((e) => ({ ...e }));
  ruVersion = 1;
};
const isAdmin = () => viewer()?.key === 'pm';
const thView = () => ({ thresholds, defaults: { bei_min: 0.95, lag_max_pct: 5, fs_min_pct: 90, card_enabled: false }, updated_at: null, updated_by: null, version: thVersion, can_edit: isAdmin() });
const ruView = () => ({ entries, max: 20, updated_at: null, updated_by: null, version: ruVersion, can_edit: isAdmin() });

export const scheduleHealthHandlers = [
  http.get(`${B}/settings/schedule-health`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(thView(), { headers: { ETag: `"${thVersion}"` } });
  }),
  http.put(`${B}/settings/schedule-health`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const b = (await request.json()) as { bei_min?: number; lag_max_pct?: number; fs_min_pct?: number; card_enabled?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (typeof b.bei_min !== 'number' || b.bei_min < 0 || b.bei_min > 1) errs.push({ path: '/bei_min', code: 'out_of_range' });
    if (typeof b.lag_max_pct !== 'number' || b.lag_max_pct < 0 || b.lag_max_pct > 100) errs.push({ path: '/lag_max_pct', code: 'out_of_range' });
    if (typeof b.fs_min_pct !== 'number' || b.fs_min_pct < 0 || b.fs_min_pct > 100) errs.push({ path: '/fs_min_pct', code: 'out_of_range' });
    if ((b.reason ?? '').trim().length < 3) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return problem(422, 'validation_failed', 'Validation failed', { errors: errs });
    if (typeof b.card_enabled !== 'boolean') errs.push({ path: '/card_enabled', code: 'required' });
    thresholds = { bei_min: b.bei_min!, lag_max_pct: b.lag_max_pct!, fs_min_pct: b.fs_min_pct!, card_enabled: b.card_enabled! };
    thVersion += 1;
    return HttpResponse.json(thView(), { headers: { ETag: `"${thVersion}"` } });
  }),
  http.get(`${B}/dashboard/schedule-health`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      date: '2026-12-09',
      thresholds,
      scope: { tasks_baseline_due: 40, due_approved: 36, dep_links: 12, fs_links: 11, lagged_links: 1 },
      metrics: { bei: 0.9, lag_pct: 8, fs_pct: 100 },
      warnings: [{ check: 'bei', value: 0.9, threshold: thresholds.bei_min }, { check: 'lag', value: 8, threshold: thresholds.lag_max_pct }],
    });
  }),
  http.get(`${B}/settings/site-rollups`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json(ruView(), { headers: { ETag: `"${ruVersion}"` } });
  }),
  http.put(`${B}/settings/site-rollups`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    const b = (await request.json()) as { entries?: SiteRollupEntry[]; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    const next = b.entries ?? [];
    if (next.length > 20) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/entries', code: 'out_of_range' }] });
    for (let i = 0; i < next.length; i += 1) {
      const e = next[i]!;
      if (!/^[a-z][a-z0-9_]{0,39}$/.test(e.key)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: `/entries/${i}/key`, code: 'invalid' }] });
    }
    entries = next;
    ruVersion += 1;
    return HttpResponse.json(ruView(), { headers: { ETag: `"${ruVersion}"` } });
  }),
  http.get(`${B}/sites/:id/rollups`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({ entries: entries.map((e) => ({ ...e, field: e.field ?? null, value: e.kind === 'count' ? '3' : '12' })) });
  }),
];
