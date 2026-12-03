import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import type { AutomationRule, AutomationRuleInput, AutomationLog, AutomationBuilder } from '@/api/settings';
import type { AutomationRule, AutomationRuleInput, AutomationLog } from '@/api/settings';
import { db, save, viewer } from './db';
import { guard, problem } from './handlers';
import { REGISTER_DEFS } from './registersData';

interface Store { rules: AutomationRule[]; logs: Record<string, AutomationLog['items']>; builder?: AutomationBuilder }
const OFF: AutomationBuilder = { enabled: false, max_rules_per_register: 50, max_clauses: 10, log_keep_days: 90 };
interface Store { rules: AutomationRule[]; logs: Record<string, AutomationLog['items']> }
const state = (): Store => {
  const cfg = db().cfg as unknown as { automationRules?: Store };
  return cfg.automationRules ??= { rules: [], logs: {} };
};
const admin = () => guard() ?? (viewer()?.key === 'pm' || viewer()?.key === 'admin' ? null : problem(403, 'action_forbidden', 'System Admin only'));
const invalid = () => problem(422, 'validation_failed', 'Invalid rule or reason');
const valid = (rule: AutomationRuleInput, reason: unknown) => rule && /^[a-z][a-z0-9_]{1,40}$/.test(rule.code) && rule.name?.trim() && rule.register_key && Array.isArray(rule.when) && rule.when.length <= 10 && Array.isArray(rule.actions) && rule.actions.length > 0 && rule.actions.length <= 5 && typeof reason === 'string' && reason.trim().length >= 3;

const off = () => state().builder?.enabled ? null : problem(409, 'conflict', 'The automation rule builder is switched off.');

export const automationRuleHandlers = [
  http.get(`${B}/settings/automation-builder`, () => { const g = admin(); if (g) return g; return HttpResponse.json(state().builder ?? OFF); }),
  http.put(`${B}/settings/automation-builder`, async ({ request }) => {
    const g = admin(); if (g) return g;
    const { reason, ...cfg } = await request.json() as AutomationBuilder & { reason?: string };
    if (typeof reason !== 'string' || reason.trim().length < 3) return invalid();
    state().builder = cfg; save(); return HttpResponse.json(cfg);
  }),
export const automationRuleHandlers = [
  http.get(`${B}/settings/automation-rules`, () => {
    const g = admin(); if (g) return g;
    const s = state();
    return HttpResponse.json({ rules: s.rules.map((r) => { const live = (s.logs[r.id] ?? []).filter((l) => !l.dry_run); return { ...r, runs: live.length, last_run: live[0]?.at ?? null }; }), registers: REGISTER_DEFS.map((r) => ({ register_key: r.register_key, name_en: r.name_en, name_ar: r.name_ar ?? r.name_en })), max_rules: 200 });
  }),
  http.post(`${B}/settings/automation-rules`, async ({ request }) => {
    const g = admin() ?? off(); if (g) return g;
    const g = admin(); if (g) return g;
    const b = await request.json() as { rule: AutomationRuleInput; reason: string };
    if (!valid(b.rule, b.reason) || state().rules.some((r) => r.code === b.rule.code) || state().rules.length >= 200) return invalid();
    const r: AutomationRule = { ...b.rule, enabled: b.rule.enabled ?? false, id: crypto.randomUUID(), version: 1, updated_at: new Date().toISOString() };
    state().rules.push(r); save(); return HttpResponse.json(r);
  }),
  http.put(`${B}/settings/automation-rules/:id`, async ({ request, params }) => {
    const g = admin() ?? off(); if (g) return g;
    const g = admin(); if (g) return g;
    const b = await request.json() as { rule: AutomationRuleInput; reason: string; version?: number };
    const r = state().rules.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Rule not found');
    if (b.version !== r.version) return problem(409, 'version_conflict', 'Rule changed');
    if (!valid(b.rule, b.reason) || state().rules.some((x) => x.id !== r.id && x.code === b.rule.code)) return invalid();
    Object.assign(r, b.rule, { version: r.version + 1, updated_at: new Date().toISOString() }); save(); return HttpResponse.json(r);
  }),
  http.delete(`${B}/settings/automation-rules/:id`, async ({ request, params }) => {
    const g = admin(); if (g) return g;
    const b = await request.json() as { reason?: string }; if (!b.reason || b.reason.trim().length < 3) return invalid();
    const s = state(); const r = s.rules.find((x) => x.id === params.id); if (!r) return problem(404, 'not_found', 'Rule not found');
    if (s.logs[r.id]?.length) { r.enabled = false; r.version++; } else s.rules = s.rules.filter((x) => x.id !== r.id);
    save(); return HttpResponse.json({ id: r.id, deleted: true });
  }),
  http.get(`${B}/settings/automation-rules/:id/log`, ({ params }) => {
    const g = admin(); if (g) return g;
    return HttpResponse.json({ rule_id: params.id, items: state().logs[String(params.id)] ?? [] });
  }),
  http.post(`${B}/settings/automation-rules/preview`, async ({ request }) => {
    const g = admin() ?? off(); if (g) return g;
    const g = admin(); if (g) return g;
    const b = await request.json() as AutomationRuleInput & { id?: string | null };
    if (!Array.isArray(b.when) || !Array.isArray(b.actions)) return invalid();
    const records = db().reg.records.filter((r) => r.register_key === b.register_key).slice(0, 200);
    const matches = records.filter((r) => b.when.every((c) => { const v = c.field === 'state' ? r.state : r.data[c.field]; switch (c.op) { case 'eq': return v === c.value; case 'ne': return v !== c.value; case 'in': return Array.isArray(c.value) && c.value.includes(v); case 'gt': return typeof v === 'number' && typeof c.value === 'number' && v > c.value; case 'lt': return typeof v === 'number' && typeof c.value === 'number' && v < c.value; case 'empty': return v == null || v === ''; case 'filled': return v != null && v !== ''; case 'changed': return b.on === 'created' && v !== undefined; } }));
    const effects: string[] = [];
    for (const r of matches.slice(0, 20)) {
      const e = b.actions.map((a) => ({ kind: a.kind, ok: true, summary: `${a.kind}: ${r.data.code ?? r.id}` }));
      effects.push(...e.map((a) => a.summary));
      if (b.id) (state().logs[b.id] ??= []).unshift({ id: Date.now() + effects.length, record_id: r.id, dry_run: true, matched: true, effects: e, actor: null, at: new Date().toISOString() });
    }
    save(); return HttpResponse.json({ records: records.length, matched: matches.length, sampled: Math.min(20, matches.length), effects });
  }),
];
