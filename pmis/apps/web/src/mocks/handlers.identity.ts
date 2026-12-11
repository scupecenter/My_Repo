// MSW handlers of GAP2-05 (migration 8910): Settings > Security > Identity. The Microsoft 365 preset, the SAML service provider and IdPs, and the SCIM setting. Synthetic data only.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import type { ExtSetting, M365Config, SamlIdp, SamlSp } from '@/api/identity';
import { viewer } from './db';
import { guard, problem } from './handlers';

const B = API_BASE;
const isAdmin = () => viewer()?.key === 'pm';
const needAdmin = () => guard() ?? (isAdmin() ? null : problem(403, 'action_forbidden', 'Administrators only'));
const tag = (n: number) => ({ headers: { ETag: `"${n}"` } });
const fields = (path: string, code: string) => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path, code }] });
const stale = (req: Request, v: number) => { const h = req.headers.get('If-Match'); return !h ? problem(428, 'precondition_required', 'If-Match is required') : Number(h.replace(/"/g, '')) !== v ? problem(412, 'precondition_failed', 'Changed by someone else; reload') : null; };
const badReason = (r: unknown) => (typeof r !== 'string' || r.trim().length < 3 ? fields('/reason', 'required') : null);

let m365: { config: M365Config; version: number; updated_at: string | null } = {
  config: { enabled: false, tenant_id: '', issuer_template: 'https://login.microsoftonline.com/{tenant}/v2.0', oidc_enabled: false, saml_enabled: false, scim_enabled: false, jit_provision: false, allowed_domains: [] }, version: 1, updated_at: null };
let sp: SamlSp = { entity_id: '', acs_url: '', enabled: false, version: 0 };
let idps: SamlIdp[] = [];
let scim: ExtSetting = { kind: 'scim', enabled: false, config: {}, has_secret: false, version: 0, updated_at: null };

export const identityHandlers = [
  http.get(`${B}/settings/m365-sso`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ ...m365, can_edit: isAdmin() }, tag(m365.version)); }),
  http.put(`${B}/settings/m365-sso`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { config?: M365Config; reason?: string };
    const r = badReason(b.reason); if (r) return r;
    const c = b.config; if (!c) return fields('/config', 'required');
    const p = stale(request, m365.version); if (p) return p;
    if (c.enabled && !c.tenant_id.trim()) return fields('/config/tenant_id', 'required');
    if (!c.enabled && (c.oidc_enabled || c.saml_enabled || c.scim_enabled)) return problem(422, 'validation_failed', 'A carrier can be chosen only while the preset is on.');
    if (JSON.stringify(c) === JSON.stringify(m365.config)) return problem(409, 'invalid_transition', 'This is already the preset in force.');
    m365 = { config: { ...c, allowed_domains: c.allowed_domains.map((d) => d.toLowerCase()) }, version: m365.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json({ ...m365, can_edit: true }, tag(m365.version));
  }),
  http.get(`${B}/settings/integrations/saml`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: idps, sp }); }),
  http.put(`${B}/settings/integrations/saml/sp`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Partial<SamlSp> & { reason?: string };
    const r = badReason(b.reason); if (r) return r;
    const p = stale(request, sp.version); if (p) return p;
    if (b.enabled && (!b.entity_id || !(b.acs_url ?? '').startsWith('https://'))) return fields('/acs_url', 'invalid');
    sp = { entity_id: b.entity_id ?? '', acs_url: b.acs_url ?? '', enabled: !!b.enabled, version: sp.version + 1 };
    return HttpResponse.json(sp, tag(sp.version));
  }),
  http.put(`${B}/settings/integrations/saml/idps/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as Record<string, unknown> & { reason?: string; label?: string; entity_id?: string; sso_url?: string; certificate?: string; allowed_domains?: string[] };
    const r = badReason(b.reason); if (r) return r;
    const cur = idps.find((i) => i.id === params.id);
    const p = stale(request, cur?.version ?? 0); if (p) return p;
    if (!b.label || !b.entity_id) return fields('/label', 'required');
    if (!(b.sso_url ?? '').startsWith('https://')) return fields('/sso_url', 'invalid');
    if (!cur && !(b.certificate ?? '').trim()) return fields('/certificate', 'required');
    const next = { ...(cur ?? { id: crypto.randomUUID(), cert_sha256: 'ab'.repeat(32), linked_users: 0 }), ...b, version: (cur?.version ?? 0) + 1 } as unknown as SamlIdp;
    delete (next as unknown as Record<string, unknown>).certificate; delete (next as unknown as Record<string, unknown>).reason;
    idps = cur ? idps.map((i) => (i.id === cur.id ? next : i)) : [...idps, next];
    return HttpResponse.json(next, tag(next.version));
  }),
  http.delete(`${B}/settings/integrations/saml/idps/:id`, async ({ request, params }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json().catch(() => ({}))) as { reason?: string };
    const r = badReason(b.reason); if (r) return r;
    idps = idps.filter((i) => i.id !== params.id);
    return new HttpResponse(null, { status: 204 });
  }),
  http.get(`${B}/settings/integrations/external`, () => { const g = needAdmin(); if (g) return g; return HttpResponse.json({ items: [scim] }); }),
  http.put(`${B}/settings/integrations/external/:kind`, async ({ request }) => {
    const g = needAdmin(); if (g) return g;
    const b = (await request.json()) as { enabled?: boolean; secret?: string; clear_secret?: boolean; reason?: string };
    const r = badReason(b.reason); if (r) return r;
    if (b.secret !== undefined && b.secret.length < 16) return fields('/secret', 'too_short');
    const has = b.clear_secret ? false : b.secret ? true : scim.has_secret;
    if (b.enabled && !has) return fields('/secret', 'required');
    scim = { ...scim, enabled: !!b.enabled, has_secret: has, version: scim.version + 1, updated_at: new Date().toISOString() };
    return HttpResponse.json(scim);
  }),
];
