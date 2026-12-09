// MSW handlers of the Integration doors (spec erp-linkage, PR-B). State is per mock database (module memory): one ERP link
// with runs, journal rows, a parked item, a conflict, reconciliation rows, health, the relation graph, the tab-level
// globals, the link's policies, templates (one shipped), identities and ownership rows. Actions change the state as the
// real doors would, so the screens can be exercised end to end.
import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard, problem } from './handlers';

const B = API_BASE;
const reasoned = (b: unknown) => typeof (b as { reason?: string }).reason === 'string' && (b as { reason: string }).reason.trim().length > 0;
const noReason = () => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'too_short', message: 'A reason is required.' }] });

type TemplateRow = { id: string; code: string; label: string; kind: string; builtin: boolean; body: Record<string, unknown>; version: number };
type IdentityRow = { id: string; link_id: string; label: string; prefixes: string[]; expires_at: string; ip_allowlist: string[]; last_used_at: string | null; revoked_at: string | null };
type RunRow = { id: string; link_id: string; link_label: string; kind: string; status: string; started_at: string; finished_at: string; counts: { read: number; created: number; updated: number; skipped: number; failed: number }; reversible: boolean; reversed_at: string | null };

const GLOBALS = {
  skew_seconds: 300, idempotency_window_hours: 24,
  retry: { max_attempts: 3, backoff: 'fixed', base_seconds: 60, jitter: true },
  dlq_retention_days: 90, mapping_max_entries: 40, value_maps_max_entries: 10000, journal_retention_days: 180, journal_page_size: 100,
  conflicts_retention_days: 180, rollback_window_days: 30, identities_max_per_link: 5, identities_expiry_days: 365, identities_rate_per_min: 120,
  keys_max_active: 2, credential_expiry_days: 30,
  health: { dead_threshold: 1, failure_rate_pct: 20, no_success_hours: 24 },
  correlation_header: 'x-correlation-id', outbox: { enabled: false, retention_days: 30 },
  subscription_api_enabled: false, feed_page_cap: 1000, currency_precision: 2, version: 1,
};

const LINK = { id: 'lnk-1', code: 'erp-finance', label: 'Finance ERP', channel: 'rest', mode: 'test', enabled: false, registers: ['procurement'], created_at: '2026-12-01T10:00:00Z' };

const db = {
  links: [LINK],
  runs: [
    { id: 'run-1', link_id: 'lnk-1', link_label: 'Finance ERP', kind: 'pull', status: 'done', started_at: '2026-12-08T20:00:00Z', finished_at: '2026-12-08T20:01:10Z', counts: { read: 12, created: 2, updated: 10, skipped: 0, failed: 0 }, reversible: true, reversed_at: null },
    { id: 'run-2', link_id: 'lnk-1', link_label: 'Finance ERP', kind: 'push', status: 'failed', started_at: '2026-12-09T06:00:00Z', finished_at: '2026-12-09T06:00:40Z', counts: { read: 5, created: 0, updated: 4, skipped: 0, failed: 1 }, reversible: true, reversed_at: null },
  ] as RunRow[],
  journal: [
    { id: 'j-1', link_id: 'lnk-1', link_label: 'Finance ERP', at: '2026-12-09T06:00:39Z', direction: 'out', kind: 'upsert', status: 'failed', correlation_id: 'c-9001', detail: 'PO-118: HTTP 503 from the ERP' },
    { id: 'j-2', link_id: 'lnk-1', link_label: 'Finance ERP', at: '2026-12-09T06:00:20Z', direction: 'out', kind: 'upsert', status: 'ok', correlation_id: 'c-9002', detail: 'PO-117 updated' },
  ],
  dead: [{ id: 'd-1', link_id: 'lnk-1', at: '2026-12-09T06:00:39Z', entity: 'procurement', key: 'PO-118', error: 'HTTP 503 from the ERP', attempts: 3 }],
  conflicts: [{ id: 'c-1', at: '2026-12-08T20:00:44Z', link_id: 'lnk-1', link_label: 'Finance ERP', register_key: 'procurement', record_id: 'r-102', record_label: 'PO-102', field: 'total', incoming: '4200', current: '4100', state: 'open' }],
  recon: [{ id: 'rc-1', link_id: 'lnk-1', link_label: 'Finance ERP', register_key: 'procurement', period: '2026-W49', count_ours: 130, count_theirs: 131, checksum_match: false, mismatches: 1, ran_at: '2026-12-08T21:00:00Z' }],
  templates: [{ id: 'tpl-1', code: 'rest-json', label: 'Generic REST/JSON', kind: 'connector', builtin: true, body: { channel: 'rest' }, version: 1 }] as TemplateRow[],
  identities: [{ id: 'idn-1', link_id: 'lnk-1', label: 'middleware-prod', prefixes: ['po/'], expires_at: '2027-12-01T00:00:00Z', ip_allowlist: [] as string[], last_used_at: null, revoked_at: null }] as IdentityRow[],
  ownership: [{ register_key: 'procurement', field: 'total', owner: 'erp', warn_on_edit: true }],
  globals: { ...GLOBALS },
  policies: { enabled: false, mode: 'test', channel: 'rest', contract_version: '', idempotency_required: false, silence_window: '', retry_max_attempts: 3, retry_backoff: 'exponential', retry_base_seconds: 60, retry_jitter: true, dlq_requeue: 'after_fix', dlq_requeue_interval_hours: 6, dlq_requeue_cap: 5, schedule_cron: '', schedule_window: 'anytime', schedule_batch_size: 100, recon_schedule: '', recon_mismatch_cap: 20, health_dead_threshold: 5, health_failure_rate_pct: 50, health_no_success_hours: 24, mtls_enabled: false, attach_enabled: false, attach_direction: 'both', attach_max_mb: 10, edi_template: '', provenance_enabled: true, transforms_enabled: true, version: 3 },
};

const page = <T,>(items: T[]) => ({ items, page: { next_cursor: null } });
const health = () => ({ items: db.links.map((l) => ({ link_id: l.id, code: l.code, label: l.label, mode: l.mode, enabled: l.enabled, last_success_at: '2026-12-08T20:01:10Z', lag_seconds: null, dead_count: db.dead.length, failure_rate_pct: 20, status: db.dead.length >= db.globals.health.dead_threshold ? 'failing' : 'ok', silenced_until: null })) });

export const integrationHandlers = [
  http.get(`${B}/integration/links`, () => guard() ?? HttpResponse.json({ items: db.links })),
  http.post(`${B}/integration/links`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { code?: string; label?: string; channel?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.code?.trim() || !b.label?.trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'too_short', message: 'Code and label are required.' }] });
    const id = `lnk-${db.links.length + 1}`;
    db.links.push({ ...LINK, id, code: b.code.trim(), label: b.label.trim(), channel: b.channel ?? 'rest', mode: 'test', enabled: false });
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.get(`${B}/integration/runs`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const link = u.searchParams.get('link'); const status = u.searchParams.get('status');
    return HttpResponse.json(page(db.runs.filter((r) => (!link || r.link_id === link) && (!status || r.status === status))));
  }),
  http.get(`${B}/integration/journal`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const link = u.searchParams.get('link'); const status = u.searchParams.get('status');
    return HttpResponse.json(page(db.journal.filter((r) => (!link || r.link_id === link) && (!status || r.status === status))));
  }),
  http.get(`${B}/integration/dead-letter`, () => guard() ?? HttpResponse.json(page(db.dead))),
  http.get(`${B}/integration/conflicts`, ({ request }) => {
    const g = guard(); if (g) return g;
    const state = new URL(request.url).searchParams.get('state');
    return HttpResponse.json(page(db.conflicts.filter((c) => !state || c.state === state)));
  }),
  http.get(`${B}/integration/reconciliation`, () => guard() ?? HttpResponse.json(page(db.recon))),
  http.get(`${B}/integration/health`, () => guard() ?? HttpResponse.json(health())),
  http.get(`${B}/integration/graph`, () => guard() ?? HttpResponse.json({ nodes: db.links.map((l) => ({ id: l.id, label: l.label, kind: 'link' })), edges: [{ from: 'erp-finance', to: 'procurement', direction: 'both' }] })),
  http.get(`${B}/settings/integrations/global`, () => guard() ?? HttpResponse.json({ ...db.globals })),
  http.patch(`${B}/settings/integrations/global`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as Record<string, unknown> & { version?: number };
    if (!reasoned(b)) return noReason();
    if (b.version !== db.globals.version) return problem(412, 'precondition_failed', 'The settings changed since you read them. Reload and try again.');
    const rest = Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'reason' && k !== 'version'));
    db.globals = { ...db.globals, ...rest, version: db.globals.version + 1 };
    return HttpResponse.json({ ...db.globals });
  }),
  http.get(`${B}/integration/links/:id/policies`, () => guard() ?? HttpResponse.json({ ...db.policies })),
  http.patch(`${B}/integration/links/:id/policies`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as Record<string, unknown> & { version?: number };
    if (!reasoned(b)) return noReason();
    if (b.version !== db.policies.version) return problem(412, 'precondition_failed', 'The policies changed since you read them. Reload and try again.');
    const rest = Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'reason' && k !== 'version'));
    db.policies = { ...db.policies, ...rest, version: db.policies.version + 1 };
    return HttpResponse.json({ ...db.policies });
  }),
  http.get(`${B}/integration/templates`, () => guard() ?? HttpResponse.json({ items: db.templates })),
  http.post(`${B}/integration/templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { code?: string; label?: string; kind?: string; body?: unknown; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.code?.trim() || !b.label?.trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'too_short', message: 'Code and label are required.' }] });
    if (db.templates.some((t) => t.code === b.code!.trim())) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'conflict', message: 'The code is taken.' }] });
    const id = `tpl-${db.templates.length + 1}`;
    db.templates.push({ id, code: b.code.trim(), label: b.label.trim(), kind: (b.kind ?? 'connector') as string, builtin: false, body: (b.body ?? {}) as Record<string, unknown>, version: 1 });
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.patch(`${B}/integration/templates/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const t = db.templates.find((x) => x.id === params.id);
    if (!t) return problem(404, 'not_found', 'Not found');
    const b = await request.json() as { label?: string; body?: unknown; version?: number; reason?: string };
    if (!reasoned(b)) return noReason();
    if (t.builtin) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/id', code: 'invalid', message: 'A shipped template changes by copy, not in place.' }] });
    t.label = b.label ?? t.label; t.body = (b.body ?? t.body) as Record<string, unknown>; t.version += 1;
    return HttpResponse.json({ ok: true });
  }),
  http.get(`${B}/integration/identities`, ({ request }) => {
    const g = guard(); if (g) return g;
    const link = new URL(request.url).searchParams.get('link');
    return HttpResponse.json({ items: db.identities.filter((i) => !link || i.link_id === link) });
  }),
  http.post(`${B}/integration/identities`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { link_id?: string; label?: string; prefixes?: string[]; expires_at?: string; ip_allowlist?: string[]; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.label?.trim() || !b.expires_at) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/label', code: 'too_short', message: 'Label and expiry are required.' }] });
    const id = `idn-${db.identities.length + 1}`;
    db.identities.push({ id, link_id: b.link_id ?? 'lnk-1', label: b.label.trim(), prefixes: b.prefixes ?? [], expires_at: b.expires_at, ip_allowlist: b.ip_allowlist ?? [], last_used_at: null, revoked_at: null });
    return HttpResponse.json({ id, secret: `sham_int_secret_${id}_once` }, { status: 201 });
  }),
  http.post(`${B}/integration/identities/:id/revoke`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { reason?: string };
    if (!reasoned(b)) return noReason();
    const i = db.identities.find((x) => x.id === params.id);
    if (!i) return problem(404, 'not_found', 'Not found');
    i.revoked_at = new Date().toISOString();
    return HttpResponse.json({ ok: true });
  }),
  http.get(`${B}/integration/ownership`, ({ request }) => {
    const g = guard(); if (g) return g;
    const reg = new URL(request.url).searchParams.get('register');
    return HttpResponse.json({ items: db.ownership.filter((r) => !reg || r.register_key === reg) });
  }),
  http.patch(`${B}/integration/ownership`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { rows?: { register_key: string; field: string; owner: string; warn_on_edit: boolean }[]; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!Array.isArray(b.rows)) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/rows', code: 'invalid_type', message: 'rows is a list.' }] });
    db.ownership = b.rows;
    return HttpResponse.json({ ok: true });
  }),
  // Ops actions: each takes a reason and changes the state the way the real door would.
  http.post(`${B}/integration/links/:id/run-now`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    const id = `run-${db.runs.length + 1}`;
    db.runs.unshift({ id, link_id: 'lnk-1', link_label: 'Finance ERP', kind: 'pull', status: 'done', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), counts: { read: 3, created: 1, updated: 2, skipped: 0, failed: 0 }, reversible: true, reversed_at: null });
    return HttpResponse.json({ id });
  }),
  http.post(`${B}/integration/links/:id/pause`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    db.links[0]!.enabled = false;
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/links/:id/silence`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/links/:id/reconcile-now`, async ({ request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    const id = `rc-${db.recon.length + 1}`;
    db.recon.unshift({ id, link_id: 'lnk-1', link_label: 'Finance ERP', register_key: 'procurement', period: '2026-W50', count_ours: 131, count_theirs: 131, checksum_match: true, mismatches: 0, ran_at: new Date().toISOString() });
    return HttpResponse.json({ id });
  }),
  http.post(`${B}/integration/runs/:id/rollback`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    const r = db.runs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.status = 'rolled_back';
    r.reversed_at = new Date().toISOString();
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/dead-letter/:id/requeue`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    db.dead = db.dead.filter((d) => d.id !== params.id);
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/dead-letter/:id/discard`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    db.dead = db.dead.filter((d) => d.id !== params.id);
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/conflicts/:id/resolve`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { pick?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    if (b.pick !== 'incoming' && b.pick !== 'current') return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/pick', code: 'invalid', message: 'pick is incoming or current.' }] });
    const c = db.conflicts.find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    c.state = 'resolved';
    return HttpResponse.json({ ok: true });
  }),
];
