// MSW handlers of the VoIP section (M6, migration 2210). Synthetic calls only; the rules mirror the database doors:
// the module switch is off by default and flips with a reason and a step-up; the CDR webhook stays off until an admin
// regenerates a token and turns it on; an imported row with an external_id already seen is a duplicate.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { CallLog, CallLogInput, CdrState, VoipModuleState } from '@/api/voip';
import { stepUpValid } from './db';
import { guard, problem, stepUp } from './handlers';

const B = API_BASE;
let moduleState: VoipModuleState = { enabled: true, version: 2, updated_at: '2026-12-02T10:00:00Z', updated_by: null };
let cdrState: CdrState = { enabled: false, token_set: false, version: 1, updated_at: '2026-12-02T10:00:00Z', updated_by: null };
let cdrToken = '';
const calls: CallLog[] = [
  { id: '7b110000-0000-4000-8000-000000000001', user_id: '00000000-0000-4000-8000-000000000001', direction: 'out', number: '+218910000001', at: '2026-12-02T09:00:00Z', duration_sec: 95, outcome: 'answered', site_id: '5a1e0000-0000-4000-8000-000000000101', register_key: null, record_id: null, note: 'Daily coordination (synthetic)', source: 'manual', created_at: '2026-12-02T09:02:00Z' },
];

const reasonOk = (b: { reason?: string }): boolean => typeof b.reason === 'string' && b.reason.trim().length >= 3;
const reasonProblem = () => problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/reason', code: 'required', message: 'A reason of at least 3 characters.' }] });

export const voipHandlers = [
  http.get(`${B}/voip/module`, () => HttpResponse.json(moduleState)),
  http.put(`${B}/voip/module`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean') return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/enabled', code: 'invalid', message: 'true or false.' }] });
    if (!reasonOk(b)) return reasonProblem();
    moduleState = { ...moduleState, enabled: b.enabled, version: moduleState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(moduleState);
  }),
  http.get(`${B}/voip/cdr`, () => HttpResponse.json(cdrState)),
  http.put(`${B}/voip/cdr`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { enabled?: boolean; reason?: string };
    if (typeof b.enabled !== 'boolean') return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/enabled', code: 'invalid', message: 'true or false.' }] });
    if (b.enabled && !cdrState.token_set) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/enabled', code: 'invalid', message: 'Regenerate the webhook token first.' }] });
    if (!reasonOk(b)) return reasonProblem();
    cdrState = { ...cdrState, enabled: b.enabled, version: cdrState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(cdrState);
  }),
  http.post(`${B}/voip/cdr/token`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!stepUpValid()) return stepUp();
    const b = (await request.json()) as { reason?: string };
    if (!reasonOk(b)) return reasonProblem();
    cdrToken = `cdr_synthetic_${Math.random().toString(36).slice(2, 12)}`;
    cdrState = { ...cdrState, token_set: true, version: cdrState.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...cdrState, token: cdrToken });
  }),
  http.get(`${B}/voip/calls`, () => (moduleState.enabled ? HttpResponse.json(calls) : problem(409, 'voip_off', 'The VoIP section is off for this company. A System Admin turns it on in Settings > Calls.'))),
  http.post(`${B}/voip/calls`, async ({ request }) => {
    if (!moduleState.enabled) return problem(409, 'voip_off', 'The VoIP section is off.');
    const b = (await request.json()) as CallLogInput;
    if (!b.direction || !b.number || b.number.trim().length < 2) return problem(422, 'validation_failed', 'The request is not valid.', { errors: [{ path: '/number', code: 'required', message: 'Required.' }] });
    const row: CallLog = {
      id: crypto.randomUUID(), user_id: '00000000-0000-4000-8000-000000000001', direction: b.direction as CallLog['direction'], number: b.number.trim(),
      at: new Date().toISOString(), duration_sec: b.duration_sec ?? 0, outcome: (b.outcome ?? 'answered') as CallLog['outcome'],
      site_id: b.site_id ?? null, register_key: b.register_key ?? null, record_id: b.record_id ?? null, note: b.note ?? '', source: 'manual', created_at: new Date().toISOString(),
    };
    calls.unshift(row);
    return HttpResponse.json(row, { status: 201 });
  }),
  http.post(`${B}/integrations/cdr`, async ({ request }) => {
    if (!cdrState.enabled) return problem(409, 'cdr_off', 'The CDR import is off. A System Admin enables it in Settings > Calls.');
    const b = (await request.json()) as { token?: string; rows?: { external_id?: string }[] };
    if (b.token !== cdrToken || cdrToken === '') return problem(401, 'unauthenticated', 'Sign in to continue.');
    const seen = new Set(calls.map((c) => `${c.source}:${c.note}`));
    let imported = 0;
    let duplicates = 0;
    for (const r of b.rows ?? []) {
      const key = `pbx:${r.external_id ?? ''}`;
      if (r.external_id && seen.has(key)) { duplicates += 1; continue; }
      seen.add(key);
      imported += 1;
    }
    return HttpResponse.json({ imported, duplicates });
  }),
];
