// MSW handlers of FT-03 (migration 4264): the SAML settings and the public provider list. Synthetic data; the rules mirror the database.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { db, viewer } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
type Idp = Record<string, unknown> & { id: string; version: number; enabled: boolean };
const st = () => {
  const c = db().cfg as { saml?: { sp: { entity_id: string; acs_url: string; enabled: boolean; version: number }; idps: Idp[] } };
  return (c.saml ??= { sp: { entity_id: '', acs_url: '', enabled: false, version: 0 }, idps: [] });
};
const isAdmin = () => viewer()?.key === 'pm';
const fields = (...errors: { path: string; code: string }[]) => problem(422, 'validation_failed', 'Validation failed', { errors });
const https = (v: unknown) => typeof v === 'string' && /^https:\/\/[^/\s]+/.test(v.trim());
const reasonOk = (b: { reason?: string }) => (b.reason ?? '').trim().length >= 3;
const ver = (r: Request) => Number((r.headers.get('If-Match') ?? '').replace(/"/g, ''));
let n = 0;

export const samlHandlers = [
  http.get(`${B}/settings/integrations/saml`, () => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const s = st();
    return HttpResponse.json({ sp: s.sp, items: s.idps.map(({ certificate: _c, ...i }) => ({ ...i, cert_sha256: 'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12', linked_users: 0 })) });
  }),
  http.put(`${B}/settings/integrations/saml/sp`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const s = st();
    if (!request.headers.get('If-Match')) return problem(428, 'precondition_required', 'If-Match is required');
    if (ver(request) !== s.sp.version) return problem(409, 'conflict', 'Changed by someone else; reload');
    const b = (await request.json()) as { entity_id?: string; acs_url?: string; enabled?: boolean; reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!b.entity_id?.trim()) errs.push({ path: '/entity_id', code: 'required' });
    if (!https(b.acs_url)) errs.push({ path: '/acs_url', code: 'invalid' });
    if (!reasonOk(b)) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    s.sp = { entity_id: b.entity_id!.trim(), acs_url: b.acs_url!.trim(), enabled: !!b.enabled, version: s.sp.version + 1 };
    return HttpResponse.json(s.sp);
  }),
  http.put(`${B}/settings/integrations/saml/idps/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const s = st();
    const b = (await request.json()) as Record<string, unknown> & { reason?: string };
    const errs: { path: string; code: string }[] = [];
    if (!https(b.sso_url)) errs.push({ path: '/sso_url', code: 'invalid' });
    const cert = String(b.certificate ?? '').trim();
    if ((params.id === 'new' || cert) && !/^-----BEGIN CERTIFICATE-----/.test(cert)) errs.push({ path: '/certificate', code: 'invalid' });
    if (!reasonOk(b)) errs.push({ path: '/reason', code: 'required' });
    if (errs.length) return fields(...errs);
    if (params.id === 'new') {
      const i: Idp = { ...b, id: `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, version: 1, enabled: !!b.enabled };
      s.idps.push(i);
      return HttpResponse.json(i, { status: 201 });
    }
    const i = s.idps.find((x) => x.id === params.id); if (!i) return problem(404, 'not_found', 'Not found');
    if (ver(request) !== i.version) return problem(409, 'conflict', 'Changed by someone else; reload');
    Object.assign(i, b, { version: i.version + 1 });
    return HttpResponse.json(i);
  }),
  http.delete(`${B}/settings/integrations/saml/idps/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json().catch((err) => { console.warn('handlers.saml.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return {}; })) as { reason?: string };
    if (!reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    const s = st(); s.idps = s.idps.filter((x) => x.id !== params.id);
    return HttpResponse.json({ deleted: true });
  }),
  http.put(`${B}/settings/integrations/saml/users/:uid/link`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'Administrators only');
    const b = (await request.json()) as { allowed?: boolean; reason?: string };
    if (typeof b.allowed !== 'boolean' || !reasonOk(b)) return fields({ path: '/reason', code: 'required' });
    const c = db().cfg as { samlLinks?: Record<string, boolean> };
    const m = (c.samlLinks ??= {});
    if ((m[String(params.uid)] ?? false) === b.allowed) return problem(409, 'invalid_transition', 'This value is already set.');
    m[String(params.uid)] = b.allowed;
    return HttpResponse.json({ user_id: params.uid, saml_link_allowed: b.allowed });
  }),
  http.get(`${B}/auth/saml/providers`, () => { const s = st(); return HttpResponse.json({ enabled: s.sp.enabled, items: s.idps.filter((i) => i.enabled).map((i) => ({ id: i.id, label: i.label, entity_id: i.entity_id })) }); }),
];
