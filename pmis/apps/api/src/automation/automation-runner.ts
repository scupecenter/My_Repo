import type { AutomationAction, AutomationActionKind, AutomationClause, AutomationEvent, AutomationLogEntry, AutomationLogSink, AutomationRule, AppliedEffect } from './automation-action';

/** The most effects one event may cause across all rules (a runaway guard; the trigger-load cap of docs/ops/trigger-load.md applies to saves). */
export const MAX_EFFECTS_PER_EVENT = 20;

const empty = (v: unknown): boolean => v === undefined || v === null || v === '';

/** Does one clause hold for the event? `changed` compares the field before and after. */
export function clauseHolds(c: AutomationClause, ev: AutomationEvent): boolean {
  const cur = c.field === 'state' ? ev.after.state : ev.after[c.field];
  switch (c.op) {
    case 'eq': return cur === c.value;
    case 'ne': return cur !== c.value;
    case 'in': return Array.isArray(c.value) && c.value.includes(cur);
    case 'gt': return typeof cur === 'number' && typeof c.value === 'number' && cur > c.value;
    case 'lt': return typeof cur === 'number' && typeof c.value === 'number' && cur < c.value;
    case 'filled': return !empty(cur);
    case 'empty': return empty(cur);
    case 'changed': return (c.field === 'state' ? ev.before.state : ev.before[c.field]) !== cur;
  }
}

export const ruleMatches = (r: AutomationRule, ev: AutomationEvent): boolean =>
  r.enabled && r.register_key === ev.register_key && r.on === ev.kind && r.when.every((c) => clauseHolds(c, ev));

/**
 * Runs the rules for one event. With `dryRun` nothing is applied: the log shows what would happen. A failing effect is logged and the next one still runs; the
 * event itself is never failed by a rule (a rule must not block a save). Returns the log entries written.
 */
export async function runRules(
  rules: AutomationRule[], ev: AutomationEvent, actions: Map<AutomationActionKind, AutomationAction>, log: AutomationLogSink, opts: { dryRun: boolean; now?: () => Date },
): Promise<AutomationLogEntry[]> {
  const out: AutomationLogEntry[] = [];
  let budget = MAX_EFFECTS_PER_EVENT;
  for (const r of rules) {
    const matched = ruleMatches(r, ev);
    const effects: AppliedEffect[] = [];
    if (matched) {
      for (const a of r.actions) {
        const impl = actions.get(a.kind);
        if (!impl) { effects.push({ kind: a.kind, summary: a.kind, ok: false, error: 'action_not_available' }); continue; }
        let planned;
        try { planned = await impl.plan(a.params, ev); } catch (e) { effects.push({ kind: a.kind, summary: a.kind, ok: false, error: e instanceof Error ? e.message : 'plan_failed' }); continue; }
        for (const p of planned) {
          if (budget <= 0) { effects.push({ kind: p.kind, summary: p.summary, ok: false, error: 'effect_limit' }); continue; }
          budget -= 1;
          if (opts.dryRun) { effects.push({ kind: p.kind, summary: p.summary, ok: true }); continue; }
          try { await impl.apply(p); effects.push({ kind: p.kind, summary: p.summary, ok: true }); } catch (e) { effects.push({ kind: p.kind, summary: p.summary, ok: false, error: e instanceof Error ? e.message : 'apply_failed' }); }
        }
      }
    }
    const entry: AutomationLogEntry = { rule_id: r.id, record_id: ev.record_id, dry_run: opts.dryRun, matched, effects, at: (opts.now?.() ?? new Date()).toISOString() };
    if (matched) { await log.write(entry); out.push(entry); }
  }
  return out;
}
