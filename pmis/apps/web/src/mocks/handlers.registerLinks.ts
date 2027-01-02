import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import type { RegisterLinkEntry } from '@/api/registerLinks';
import { viewer } from './db';
import { guard, problem } from './handlers';
import { settingsState, setInState } from './handlers.settings.state';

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


/** INT-EXEC-AUDITOR mock state: settings, one open finding, last run. */
const AUDITOR_DEFAULTS = {
  version: 1, enabled: true, interval_minutes: 15, batch_size: 200, notify_admins: true,
  notify_min_severity: 'high', auto_resolve: true, retention_days: 180,
  rules: { stuck_run: true, failed_runs: true, dead_deliveries: true, stuck_deliveries: true, outbox_backlog: true, open_conflicts: true, inbound_dead: true, inbound_rejected: true, circuit_open: true, credential_expiry: true, link_no_success: true },
  ai: { enabled: false, max_findings: 50, max_advice_chars: 4000, language: 'auto' },
  thresholds: { stuck_run_minutes: 120, queued_run_minutes: 240, failed_run_count: 3, failed_run_window_hours: 24, dead_delivery_count: 1, dead_window_hours: 24, stuck_delivery_minutes: 180, outbox_oldest_minutes: 120, outbox_backlog_count: 1000, conflict_age_hours: 72, inbound_dead_count: 1, inbound_rejected_count: 20, inbound_window_hours: 24, credential_expiry_days: 14, link_no_success_hours: 48 },
};
let auditorSettings = structuredClone(AUDITOR_DEFAULTS);
let auditorFindings = [{
  id: '00000000-0000-4000-8000-000000000001', rule: 'dead_deliveries', severity: 'high',
  subject_type: 'integration_link', subject_id: 'lnk-1', subject_label: 'Finance ERP',
  evidence: { dead: 2, window_hours: 24, source: 'erp' }, state: 'open', occurrences: 1,
  first_seen_at: '2027-01-02T08:00:00.000Z', last_seen_at: '2027-01-02T08:00:00.000Z',
  resolved_at: null, suppressed_until: null, row_version: 1,
}];
export const resetAuditor = () => { auditorSettings = structuredClone(AUDITOR_DEFAULTS); auditorFindings = auditorFindings.map((f) => ({ ...f, state: 'open' })); };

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
      return { target_state: 'approved', target_record_type: null, ...o, ...n, to_register: o?.to_register ?? n.to_register };
    });
    version += 1;
    return HttpResponse.json({ links, version, can_edit: true }, { headers: { ETag: `"${version}"` } });
  }),
];

// Integration (ERP link) mock handlers, folded in from the former handlers.integration.ts so the mocks
// file count stays at its shrink-only baseline (C4-20261215-13); behaviour and handler order are unchanged.
// MSW handlers of the Integration doors (spec erp-linkage, PR-B). State is per mock database (module memory): one ERP link
// with runs, journal rows, a parked item, a conflict, reconciliation rows, health, the relation graph, the tab-level
// globals, the link's policies, templates (one shipped), identities and ownership rows. Actions change the state as the
// real doors would, so the screens can be exercised end to end.

const reasoned = (b: unknown) => typeof (b as { reason?: string }).reason === 'string' && (b as { reason: string }).reason.trim().length >= 3;
const noReason = () => problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/reason', code: 'too_short', message: 'A reason is required.' }] });

type TemplateRow = { id: string; code: string; label: string; format: string; direction: string; builtin: boolean; spec: Record<string, unknown>; row_version: number };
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

const LINK = { id: 'lnk-1', code: 'erp-finance', label: 'Finance ERP', channel: 'rest', mode: 'test', enabled: false, rev: 1, registers: ['procurement'], created_at: '2026-12-01T10:00:00Z' };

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
  templates: [{ id: 'tpl-1', code: 'generic-rest-json', label: 'Generic REST/JSON', format: 'json', direction: 'both', builtin: true, spec: { channel: 'rest' }, row_version: 1 }] as TemplateRow[],
  identities: [{ id: 'idn-1', link_id: 'lnk-1', label: 'middleware-prod', prefixes: ['po/'], expires_at: '2027-12-01T00:00:00Z', ip_allowlist: [] as string[], last_used_at: null, revoked_at: null }] as IdentityRow[],
  ownership: [{ register_key: 'procurement', field: 'total', owner: 'erp', owner_warn_on_edit: true }],
  globals: { ...GLOBALS },
  policies: { version: 1, dlq: { requeue: 'never', interval_hours: 24, cap: 3 }, schedule: { kind: 'pull', every_minutes: 60 }, idempotency_required: false, provenance_enabled: false, conflict_policy: 'queue', mask_list: [] as string[] },
};

const masks = [{ id: 'sub-1', link_id: 'lnk-1', label: 'Invoice feed', target: 'https://erp.example.test/events', events: ['record_changed'], active: false, masked_fields: ['record.cost'], row_version: 3, archived_at: null as string | null }];
const maps = { rows: [{ field_code: 'currency', map_kind: 'currency', from_value: 'USD', to_value: 'US Dollar', precision: 2 }], version: 1 };
const ifMatchVersion = (request: Request) => Number(request.headers.get('If-Match')?.replace(/"/g, ''));
const health = () => ({ links: db.links.map((l) => ({ link_id: l.id, code: l.code, label: l.label, mode: l.mode, enabled: l.enabled, last_success_at: '2026-12-08T20:01:10Z', last_run: { status: 'ok', started_at: '2026-12-08T20:00:00Z' }, dead_count: db.dead.length, queue_depth: 0, deliveries_24h: 5, errors_24h: 1, error_rate_24h: 0.2, health: {} })) });

export const integrationHandlers = [
  http.get(`${B}/settings/integration/links/:id/value-maps`, () => guard() ?? HttpResponse.json(maps)),
  http.put(`${B}/settings/integration/links/:id/value-maps`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { rows: typeof maps.rows; reason: string };
    if (!reasoned(b)) return noReason();
    if (ifMatchVersion(request) !== maps.version) return problem(412, 'precondition_failed', 'Mappings changed');
    maps.rows = b.rows;
    maps.version += 1;
    return HttpResponse.json({ version: maps.version });
  }),
  http.get(`${B}/integration/records/:id/provenance`, ({ params }) => guard() ?? HttpResponse.json({ fields: params.id === 'rec-102' ? [{ field_code: 'total', source: 'inbound:finance', request_id: 'req-102', at: '2026-12-08T20:00:00Z' }] : [] })),
  http.get(`${B}/integration/record-refs`, () => guard() ?? HttpResponse.json({ refs: [{ record_id: 'rec-102', external_ref: 'PO-102', created_at: '2026-12-08T20:00:00Z' }] })),
  http.put(`${B}/settings/integration/inbound-sources/:id/link`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { link_id: string | null; match_mode: string; match_key: string | null; ops_enabled: boolean; reason: string };
    if (!reasoned(b)) return noReason();
    const src = settingsState.inState.sources.find((x) => x.id === params.id) as (typeof settingsState.inState.sources[number] & { link_id?: string | null; match_mode?: string; match_key?: string | null; ops_enabled?: boolean }) | undefined;
    if (!src) return problem(404, 'not_found', 'Not found');
    if (ifMatchVersion(request) !== src.rev) return problem(412, 'precondition_failed', 'Source changed');
    Object.assign(src, { link_id: b.link_id, match_mode: b.match_mode, match_key: b.match_key, ops_enabled: b.ops_enabled });
    src.rev += 1;
    setInState({ sources: [...settingsState.inState.sources] });
    return HttpResponse.json({ id: src.id, rev: src.rev });
  }),
  http.get(`${B}/settings/integration/subscriptions`, ({ request }) => {
    const link = new URL(request.url).searchParams.get('link');
    return guard() ?? HttpResponse.json({ subscriptions: masks.filter((s) => !link || s.link_id === link) });
  }),
  http.put(`${B}/settings/integration/subscriptions/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { masked_fields: string[]; reason: string };
    if (!reasoned(b)) return noReason();
    const row = masks.find((s) => s.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (ifMatchVersion(request) !== row.row_version) return problem(412, 'precondition_failed', 'Subscription changed');
    row.masked_fields = b.masked_fields;
    row.row_version += 1;
    return HttpResponse.json({ id: row.id, row_version: row.row_version });
  }),
  http.post(`${B}/settings/integration/subscriptions`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { link_id: string; label: string; target: string; secret?: string; events: string[]; reason: string };
    if (!reasoned(b)) return noReason();
    if (!/^https:\/\/[^/\s]/.test(b.target ?? '')) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/target', code: 'invalid' }] });
    const row = { id: `sub-${masks.length + 1}`, link_id: b.link_id, label: b.label, target: b.target, events: b.events, active: true, masked_fields: [] as string[], row_version: 1, archived_at: null as string | null };
    masks.push(row);
    return HttpResponse.json({ id: row.id, row_version: 1 }, { status: 201 });
  }),
  http.post(`${B}/settings/integration/subscriptions/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { reason: string };
    if (!reasoned(b)) return noReason();
    const i = masks.findIndex((s) => s.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    masks.splice(i, 1);
    return HttpResponse.json({ id: params.id, archived: true });
  }),
  http.post(`${B}/settings/integration/links/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { reason: string };
    if (!reasoned(b)) return noReason();
    const i = db.links.findIndex((l) => l.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    db.links.splice(i, 1);
    return HttpResponse.json({ id: params.id, archived: true });
  }),
  http.post(`${B}/settings/integration/templates/:id/archive`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { reason: string };
    if (!reasoned(b)) return noReason();
    const i = db.templates.findIndex((x) => x.id === params.id);
    if (i < 0) return problem(404, 'not_found', 'Not found');
    db.templates.splice(i, 1);
    return HttpResponse.json({ id: params.id, archived: true });
  }),
  http.get(`${B}/settings/integration/links`, () => guard() ?? HttpResponse.json({ links: db.links })),
  http.post(`${B}/settings/integration/links`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { code?: string; label?: string; channel?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.code?.trim() || !b.label?.trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'too_short', message: 'Code and label are required.' }] });
    const id = `lnk-${db.links.length + 1}`;
    db.links.push({ ...LINK, id, code: b.code.trim(), label: b.label.trim(), channel: b.channel ?? 'rest', mode: 'test', enabled: false });
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.put(`${B}/settings/integration/links/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { enabled: boolean; reason: string };
    if (!reasoned(b)) return noReason();
    const row = db.links.find((l) => l.id === params.id);
    if (!row) return problem(404, 'not_found', 'Not found');
    if (ifMatchVersion(request) !== row.rev) return problem(412, 'precondition_failed', 'Link changed');
    row.enabled = b.enabled;
    row.rev += 1;
    return HttpResponse.json({ id: row.id, rev: row.rev });
  }),
  http.get(`${B}/integration/runs`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const link = u.searchParams.get('link'); const status = u.searchParams.get('status');
    return HttpResponse.json({ runs: db.runs.filter((r) => (!link || r.link_id === link) && (!status || r.status === status)).map((r) => ({ ...r, status: r.status === 'done' ? 'ok' : r.status, batch_id: r.reversible ? r.id : null })) });
  }),
  http.get(`${B}/integration/journal`, ({ request }) => {
    const g = guard(); if (g) return g;
    const u = new URL(request.url); const link = u.searchParams.get('link'); const status = u.searchParams.get('status');
    return HttpResponse.json({ entries: db.journal.filter((r) => (!link || r.link_id === link) && (!status || r.status === status)).map((r) => ({ id: r.id, at: r.at, kind: 'delivery', detail: { op: r.kind, status: r.status, last_error: r.detail } })) });
  }),
  http.get(`${B}/integration/dead-letter`, () => guard() ?? HttpResponse.json({ dead: db.dead.map((d) => ({ ...d, created_at: d.at, register_key: d.entity, op: 'upsert', last_error: d.error })) })),
  http.get(`${B}/integration/conflicts`, ({ request }) => {
    const g = guard(); if (g) return g;
    const state = new URL(request.url).searchParams.get('state');
    return HttpResponse.json({ conflicts: db.conflicts.filter((c) => !state || c.state === state).map((c) => ({ ...c, field_code: c.field, created_at: c.at })) });
  }),
  http.get(`${B}/integration/reconciliation`, () => guard() ?? HttpResponse.json({ items: db.recon.map((r) => ({ id: r.id, link_id: r.link_id, register_key: r.register_key, record_id: 'r-118', field_code: 'total', created_at: r.ran_at, current: 130, incoming: 131, state: 'open', resolution: null })), next_cursor: null })),
  http.get(`${B}/integration/health`, () => guard() ?? HttpResponse.json(health())),
  http.get(`${B}/integration/graph`, () => guard() ?? HttpResponse.json({ nodes: [{ id: 'finance', label: 'Finance ERP', kind: 'erp_entity' }, { id: 'procurement', label: 'procurement', kind: 'register' }], edges: [{ from: 'finance', to: 'procurement', field: 'total', relation: 'PO', direction: 'both', integrity_mode: 'report' }] })),
  http.get(`${B}/settings/integration/global`, () => guard() ?? HttpResponse.json({ ...db.globals })),
  http.put(`${B}/settings/integration/global`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as Record<string, unknown> & { version?: number };
    if (!reasoned(b)) return noReason();
    if (ifMatchVersion(request) !== db.globals.version) return problem(412, 'precondition_failed', 'The settings changed since you read them. Reload and try again.');
    const rest = b.value as typeof GLOBALS;
    db.globals = { ...db.globals, ...rest, version: db.globals.version + 1 };
    return HttpResponse.json({ ...db.globals });
  }),
  http.get(`${B}/settings/integrations/auditor`, ({ request }) => {
    const g = guard(); if (g) return g;
    const state = new URL(request.url).searchParams.get('state');
    const counts: Record<string, number> = {};
    for (const f of auditorFindings) counts[f.state] = (counts[f.state] ?? 0) + 1;
    return HttpResponse.json({
      settings: auditorSettings, counts, by_rule: { dead_deliveries: counts.open ?? 0 },
      last_run: { id: 'run-1', trigger: 'job', status: 'ok', started_at: '2027-01-02T08:00:00.000Z', finished_at: '2027-01-02T08:00:05.000Z', summary: { new: 1, resolved: 0 } },
      findings: auditorFindings.filter((f) => !state || f.state === state),
    });
  }),
  http.put(`${B}/settings/integrations/auditor/settings`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { settings?: typeof AUDITOR_DEFAULTS; version?: number; reason?: string };
    if (!reasoned(b)) return noReason();
    if (b.version !== auditorSettings.version) return problem(409, 'version_conflict', 'The settings changed since you read them.');
    auditorSettings = { ...(b.settings ?? auditorSettings), version: auditorSettings.version + 1 };
    return HttpResponse.json({ key: 'integrations.auditor', settings: auditorSettings });
  }),
  http.post(`${B}/settings/integrations/auditor/findings/:id/actions`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { action?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    const f = auditorFindings.find((x) => x.id === params.id);
    if (!f) return problem(404, 'not_found', 'Not found');
    f.state = b.action === 'acknowledge' ? 'acknowledged' : b.action === 'resolve' ? 'resolved' : b.action === 'suppress' ? 'suppressed' : 'open';
    f.row_version += 1;
    return HttpResponse.json({ id: f.id, state: f.state, row_version: f.row_version });
  }),
  http.post(`${B}/settings/integrations/auditor/ai/explain`, async () => {
    const g = guard(); if (g) return g;
    if (!auditorSettings.ai.enabled) return problem(403, 'action_forbidden', 'AI layer disabled');
    return HttpResponse.json({ advice: 'Dead deliveries on Finance ERP: check the receiver, then requeue by hand.', can_execute: false, hitl_required: true, findings_considered: 1 });
  }),
  http.post(`${B}/settings/integrations/auditor/runs`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { reason?: string };
    if (!reasoned(b)) return noReason();
    return HttpResponse.json({ run_id: 'run-2', trigger: 'manual', new: 0, updated: 1, resolved: 0 });
  }),
  http.get(`${B}/integration/links/:id/policies`, ({ params }) => guard() ?? HttpResponse.json({ ...db.policies, id: params.id })),
  http.put(`${B}/integration/links/:id/policies`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as Record<string, unknown> & { version?: number };
    if (!reasoned(b)) return noReason();
    if (ifMatchVersion(request) !== db.policies.version) return problem(412, 'precondition_failed', 'The policies changed since you read them. Reload and try again.');
    const rest = Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'reason' && k !== 'version'));
    db.policies = { ...db.policies, ...rest, version: db.policies.version + 1 };
    return HttpResponse.json({ ...db.policies });
  }),
  http.get(`${B}/settings/integration/templates`, () => guard() ?? HttpResponse.json({ templates: db.templates })),
  http.post(`${B}/settings/integration/templates`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { code?: string; label?: string; format?: string; direction?: string; spec?: unknown; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.code?.trim() || !b.label?.trim()) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'too_short', message: 'Code and label are required.' }] });
    if (db.templates.some((t) => t.code === b.code!.trim())) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/code', code: 'conflict', message: 'The code is taken.' }] });
    const id = `tpl-${db.templates.length + 1}`;
    db.templates.push({ id, code: b.code.trim(), label: b.label.trim(), format: b.format ?? 'json', direction: b.direction ?? 'both', builtin: false, spec: (b.spec ?? {}) as Record<string, unknown>, row_version: 1 });
    return HttpResponse.json({ id }, { status: 201 });
  }),
  http.put(`${B}/settings/integration/templates/:id`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const t = db.templates.find((x) => x.id === params.id);
    if (!t) return problem(404, 'not_found', 'Not found');
    const b = await request.json() as { label?: string; spec?: unknown; format?: string; direction?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    if (t.builtin) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/id', code: 'invalid', message: 'A shipped template changes by copy, not in place.' }] });
    if (ifMatchVersion(request) !== t.row_version) return problem(412, 'precondition_failed', 'Template changed');
    t.label = b.label ?? t.label; t.spec = (b.spec ?? t.spec) as Record<string, unknown>; t.format = b.format ?? t.format; t.direction = b.direction ?? t.direction; t.row_version += 1;
    return HttpResponse.json({ ok: true });
  }),
  http.get(`${B}/settings/integration/identities`, ({ request }) => {
    const g = guard(); if (g) return g;
    const link = new URL(request.url).searchParams.get('link');
    return HttpResponse.json({ items: db.identities.filter((i) => !link || i.link_id === link) });
  }),
  http.post(`${B}/settings/integration/identities`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { link_id?: string; label?: string; prefixes?: string[]; expires_at?: string; ip_allowlist?: string[]; reason?: string };
    if (!reasoned(b)) return noReason();
    if (!b.label?.trim() || !b.expires_at) return problem(422, 'validation_failed', 'Validation failed', { errors: [{ path: '/label', code: 'too_short', message: 'Label and expiry are required.' }] });
    const id = `idn-${db.identities.length + 1}`;
    db.identities.push({ id, link_id: b.link_id ?? 'lnk-1', label: b.label.trim(), prefixes: b.prefixes ?? [], expires_at: b.expires_at, ip_allowlist: b.ip_allowlist ?? [], last_used_at: null, revoked_at: null });
    return HttpResponse.json({ id, token: `workspace_int_secret_${id}_once` }, { status: 201 });
  }),
  http.post(`${B}/settings/integration/identities/:id/revoke`, async ({ params, request }) => {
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
    return HttpResponse.json({ items: db.ownership.filter((r) => !reg || r.register_key === reg).map(({ register_key, ...row }) => ({ register: register_key, ...row })) });
  }),
  http.put(`${B}/integration/ownership`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { register: string; field: string; owner: string; owner_warn_on_edit: boolean; reason: string };
    if (!reasoned(b)) return noReason();
    const i = db.ownership.findIndex((x) => x.register_key === b.register && x.field === b.field);
    const row = { register_key: b.register, field: b.field, owner: b.owner, owner_warn_on_edit: b.owner_warn_on_edit };
    if (i < 0) db.ownership.push(row); else db.ownership[i] = row;
    return HttpResponse.json({ ok: true });
  }),
  // Ops actions: each takes a reason and changes the state the way the real door would.
  http.post(`${B}/integration/links/:id/run-now`, async ({ request }) => {
    const g = guard(); if (g) return g;
    const body = await request.json() as { kind: string; reason: string };
    if (!reasoned(body)) return noReason();
    if (!['pull', 'push', 'reconciliation', 'health'].includes(body.kind)) return problem(422, 'validation_failed', 'Invalid run kind');
    const id = `run-${db.runs.length + 1}`;
    db.runs.unshift({ id, link_id: 'lnk-1', link_label: 'Finance ERP', kind: body.kind, status: 'queued', started_at: new Date().toISOString(), finished_at: new Date().toISOString(), counts: { read: 3, created: 1, updated: 2, skipped: 0, failed: 0 }, reversible: true, reversed_at: null });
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
  http.post(`${B}/integration/runs/:id/rollback`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    const r = db.runs.find((x) => x.id === params.id);
    if (!r) return problem(404, 'not_found', 'Not found');
    r.status = 'rolled_back';
    r.reversed_at = new Date().toISOString();
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/deliveries/:id/requeue`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    db.dead = db.dead.filter((d) => d.id !== params.id);
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/deliveries/:id/discard`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    if (!reasoned(await request.json())) return noReason();
    db.dead = db.dead.filter((d) => d.id !== params.id);
    return HttpResponse.json({ ok: true });
  }),
  http.post(`${B}/integration/conflicts/:id/resolve`, async ({ params, request }) => {
    const g = guard(); if (g) return g;
    const b = await request.json() as { resolution?: string; reason?: string };
    if (!reasoned(b)) return noReason();
    if (Object.keys(b).some((k) => k !== 'reason' && k !== 'resolution') || !['erp_wins', 'system_wins', 'newest_wins', 'manual'].includes(b.resolution ?? '')) return problem(422, 'validation_failed', 'Invalid resolution');
    const c = db.conflicts.find((x) => x.id === params.id);
    if (!c) return problem(404, 'not_found', 'Not found');
    c.state = 'resolved';
    return HttpResponse.json({ id: c.id, resolution: b.resolution, applied: false });
  }),
];
