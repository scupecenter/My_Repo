import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import type { RegisterLinkEntry } from '@/api/registerLinks';
import { viewer } from './db';
import { guard, problem } from './handlers';

/** Contract 0.15.586: the link catalogue, as register_link_catalogue and admin_register_link_catalogue_save of migration 0713 decide it. Synthetic: a few declared links; nothing is removed. */
const SEED: RegisterLinkEntry[] = [
  { from_register: 'warehouse', field: 'procurement_order_id', to_register: 'procurement', target_state: 'approved', target_record_type: null, enforce: false, same_site: true, enabled: true },
  { from_register: 'issues', field: 'risk_entity_id', to_register: 'risks', target_state: 'approved', target_record_type: null, enforce: false, same_site: false, enabled: true },
  { from_register: 'dismantle', field: 'closing_rn_id', to_register: 'warehouse', target_state: 'approved', target_record_type: null, enforce: false, same_site: false, enabled: false },
];
let links: RegisterLinkEntry[] = SEED.map((l) => ({ ...l }));
let version = 1;
let deriveRules: { register_key: string; field: string; from_field: string; to_field: string; enabled?: boolean }[] = [];
let deriveVersion = 0;
export const resetRegisterLinks = () => { links = SEED.map((l) => ({ ...l })); version = 1; deriveRules = []; deriveVersion = 0; };
const isAdmin = () => viewer()?.key === 'pm';

export const registerLinksHandlers = [
  // S4 (0.15.1043): automation and links health, read only. Synthetic counts: the issues link has one broken record, the others are clean.
  http.get(`${B}/settings/automation-health`, () => {
    const g = guard();
    if (g) return g;
    if (!isAdmin()) return problem(403, 'action_forbidden', 'You are not allowed to do this.');
    const rows = links.filter((l) => l.enabled).map((l) => {
      const bad = l.from_register === 'issues' ? 1 : 0;
      return { register_key: l.from_register, field_code: l.field, target_register: l.to_register, rows: 5, with_value: 4, orphan_rows: bad, empty_rows: 1, voided_rows: 0, enforce: l.enforce === true, clean: bad === 0,
        orphans: bad ? [{ record_id: 'r-bad', entity_id: 'abcdef12-0000', site_id: null, value: 'x' }] : [], empties: [] };
    });
    const rules = deriveRules.map((r) => ({ ...r, enabled: r.enabled !== false, status: r.enabled === false ? 'disabled' : 'ok', pending_rows: 0 }));
    return HttpResponse.json({ links: rows, rules, summary: { links: rows.length, orphan_rows: rows.reduce((a, r) => a + r.orphan_rows, 0), empty_rows: rows.length, rules: rules.length, rules_attention: 0, enforced: rows.filter((r) => r.enforce).length } });
  }),
  // L1 (0.15.857): the auto-fill rules of the links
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
      return { target_state: 'approved', target_record_type: null, ...o, ...n, to_register: o?.to_register ?? n.to_register };
    });
    version += 1;
    return HttpResponse.json({ links, version, can_edit: true }, { headers: { ETag: `"${version}"` } });
  }),
];
