import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import type { RegisterLinkEntry } from '@/api/registerLinks';
import { viewer } from './db';
import { guard, problem } from './handlers';

/** Contract 0.15.586: the link catalogue, as register_link_catalogue and admin_register_link_catalogue_save of migration 0713 decide it. Synthetic: a few declared links; nothing is removed. */
const SEED: RegisterLinkEntry[] = [
  { from_register: 'warehouse', field: 'procurement_order_id', to_register: 'procurement', target_state: 'approved', target_record_type: null, label_fields: ['po_wo_no|pr_no', '@party'], enforce: false, same_site: true, enabled: true },
  { from_register: 'issues', field: 'risk_entity_id', to_register: 'risks', target_state: 'approved', target_record_type: null, label_fields: ['code', 'title'], enforce: false, same_site: false, enabled: true },
  { from_register: 'dismantle', field: 'closing_rn_id', to_register: 'warehouse', target_state: 'approved', target_record_type: null, label_fields: ['rn_no', 'dn_no'], enforce: false, same_site: false, enabled: false },
];
let links: RegisterLinkEntry[] = SEED.map((l) => ({ ...l }));
let version = 1;
let deriveRules: { register_key: string; field: string; from_field: string; to_field: string; enabled?: boolean }[] = [];
let deriveVersion = 0;
export const resetRegisterLinks = () => { links = SEED.map((l) => ({ ...l })); version = 1; deriveRules = []; deriveVersion = 0; };
const isAdmin = () => viewer()?.key === 'pm';

export const registerLinksHandlers = [
  // L1 (0.15.8020): the auto-fill rules of the links
  http.get(`${B}/settings/register-link-derive`, () => {
    const g = guard();
    if (g) return g;
    return HttpResponse.json({ version: deriveVersion, rules: deriveRules, updated_at: null, updated_by: null }, { headers: { ETag: `"${deriveVersion}"` } });
  }),
  http.put(`${B}/settings/register-link-derive`, async ({ request }) => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const b = (await request.json()) as { rules?: typeof deriveRules; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    deriveRules = (b.rules ?? []).map((r) => ({ ...r, enabled: r.enabled !== false }));
    deriveVersion += 1;
    return HttpResponse.json({ version: deriveVersion, rules: deriveRules, updated_at: null, updated_by: null }, { headers: { ETag: `"${deriveVersion}"` } });
  }),
  http.get(`${B}/settings/register-links`, () => {
    const g = guard();
    if (g) return g;
    return HttpResponse.json({ links, version, can_edit: isAdmin() }, { headers: { ETag: `"${version}"` } });
  }),
  http.get(`${B}/settings/register-links/check`, ({ request }) => {
    const g = guard();
    if (g) return g;
    const u = new URL(request.url);
    const l = links.find((x) => x.from_register === u.searchParams.get('register') && x.field === u.searchParams.get('field'));
    if (!l) return problem(404, 'not_found', 'Not found');
    return HttpResponse.json({ register: l.from_register, field: l.field, target_register: l.to_register, rows_with_value: 12, orphan_rows: 2, other_site_rows: 1 });
  }),
  http.put(`${B}/settings/register-links`, async ({ request }) => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const b = (await request.json()) as { links?: RegisterLinkEntry[]; reason?: string };
    if ((b.reason ?? '').trim().length < 3) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'required' }] });
    const next = b.links ?? [];
    if (links.some((o) => !next.some((n) => n.from_register === o.from_register && n.field === o.field))) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/links', code: 'no_delete' }] });
    links = next.map((n) => {
      const o = links.find((x) => x.from_register === n.from_register && x.field === n.field);
      // 4332: register, field and target never change on an existing link; record type and label fields follow the body when they are sent.
      return { target_state: 'approved', target_record_type: null, label_fields: ['code', 'name'], ...o, ...n, to_register: o?.to_register ?? n.to_register };
    });
    version += 1;
    return HttpResponse.json({ links, version, can_edit: true }, { headers: { ETag: `"${version}"` } });
  }),
];
