import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';
import type { AutomationClause, AutomationEvent, AutomationLogEntry, AutomationLogSink, AutomationRule } from './automation-action';
import { buildAdapters } from './automation-adapters';
import { PrismaAutomationDb } from './automation-db';
import { ruleMatches, runRules } from './automation-runner';

/**
 * The hook of the automation rule builder (migration 1170) in the register saves. A rule fires INSIDE the request of the person who saves the record,
 * under that person's own rights: the action functions of 1169 check the caller and the region, so a rule never reaches further than the saver.
 * `prepare` runs before the write (the enabled rules and the record as it is now), `run` after it (the event and the run). A rule must never fail the
 * save that triggered it: `run` swallows a failure of the run itself after the runner has logged what it could.
 */
export interface PreparedAutomation {
  rules: AutomationRule[];
  before: Record<string, unknown>;
}

interface SnapshotJson { state?: unknown; data?: Record<string, unknown> }
interface PreviewRecord { id: string; state: string; data: Record<string, unknown> }
export interface PreviewRule { id?: string | null; register_key: string; on: AutomationEvent['kind']; when: AutomationClause[]; actions: AutomationRule['actions'] }
export interface AutomationPreview { records: number; matched: number; sampled: number; effects: string[] }

/** The most records of the "would fire for N" preview that get the full dry run (the rest only counts). */
export const PREVIEW_SAMPLE = 20;

@Injectable()
export class AutomationService {
  constructor(private readonly db: DbService) {}

  private async rulesFor(registerKey: string, kind: AutomationEvent['kind']): Promise<AutomationRule[]> {
    const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT automation_rules_for(${registerKey}::text, ${kind}::text) AS j`);
    if (!Array.isArray(rows[0]?.j)) return [];
    return (rows[0].j as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      code: String(r.code),
      enabled: true,
      register_key: String(r.register_key),
      on: r.on as AutomationRule['on'],
      when: (Array.isArray(r.when) ? r.when : []) as AutomationRule['when'],
      actions: (Array.isArray(r.actions) ? r.actions : []) as AutomationRule['actions'],
    }));
  }

  /** The record as the caller sees it (state and data fields by code), or null when the region check hides it. */
  private async snapshot(recordId: string): Promise<Record<string, unknown> | null> {
    const rows = await this.db.tx.$queryRaw<{ j: SnapshotJson | null }[]>(Prisma.sql`SELECT automation_snapshot(${recordId}::uuid) AS j`);
    const j = rows[0]?.j;
    if (!j) return null;
    return { ...(j.data ?? {}), state: j.state };
  }

  private sink(): AutomationLogSink {
    return {
      write: async (e: AutomationLogEntry) => {
        await this.db.tx.$executeRaw`SELECT automation_log_write(${e.rule_id}::uuid, ${e.record_id}::uuid, ${e.dry_run}::boolean, ${e.matched}::boolean, ${JSON.stringify(e.effects)}::jsonb)`;
      },
    };
  }

  /**
   * Before a register write: the enabled rules of this register and event, and for an existing record its current snapshot. Null when no rule applies
   * (the common case: one indexed read, nothing more). Call it BEFORE the write, so `before` still holds the old values.
   */
  async prepare(registerKey: string, kind: AutomationEvent['kind'], recordId: string | null): Promise<PreparedAutomation | null> {
    await this.db.tx.$executeRaw`SAVEPOINT automation_prepare`;
    try {
      const rules = await this.rulesFor(registerKey, kind);
      const before = rules.length && recordId && kind !== 'created' ? ((await this.snapshot(recordId)) ?? {}) : {};
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_prepare`;
      return rules.length ? { rules, before } : null;
    } catch {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT automation_prepare`;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_prepare`;
      return null;
    }
  }

  /** Isolate the complete run so even a failed log insert cannot poison the saving request. */
  async run(registerKey: string, kind: AutomationEvent['kind'], recordId: string, prepared: PreparedAutomation | null): Promise<void> {
    if (!prepared) return;
    await this.db.tx.$executeRaw`SAVEPOINT automation_run`;
    try {
      const after = await this.snapshot(recordId);
      const changed = kind === 'created' || (kind === 'state_changed' ? after?.state !== prepared.before.state : JSON.stringify(after) !== JSON.stringify(prepared.before));
      if (after && changed) {
        const ev: AutomationEvent = { register_key: registerKey, record_id: recordId, kind, before: prepared.before, after };
        await runRules(prepared.rules, ev, buildAdapters(new PrismaAutomationDb(this.db)), this.sink(), { dryRun: false });
      }
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_run`;
    } catch {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT automation_run`;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT automation_run`;
      process.stderr.write('automation: run rolled back; the register save is preserved\n');
    }
  }

  /**
   * The "would fire for N records" test of the Settings screen: the draft rule over up to 200 current records of the register. The first 20 matches get
   * the full dry run (the same sentences a live run would apply; nothing is applied). The dry run is logged for a saved rule (its id), never for a draft.
   */
  async preview(rule: PreviewRule): Promise<AutomationPreview> {
    const rows = await this.db.tx.$queryRaw<{ j: PreviewRecord[] }[]>(Prisma.sql`SELECT automation_preview_records(${rule.register_key}::text) AS j`);
    const records = Array.isArray(rows[0]?.j) ? rows[0].j : [];
    const draft: AutomationRule = { id: rule.id ?? 'preview', code: 'preview', enabled: true, register_key: rule.register_key, on: rule.on, when: rule.when, actions: rule.actions };
    const events: AutomationEvent[] = [];
    let matched = 0;
    for (const r of records) {
      const ev: AutomationEvent = { register_key: rule.register_key, record_id: r.id, kind: rule.on, before: rule.on === 'created' ? {} : { ...(r.data ?? {}), state: r.state }, after: { ...(r.data ?? {}), state: r.state } };
      if (ruleMatches(draft, ev)) {
        matched += 1;
        if (events.length < PREVIEW_SAMPLE) events.push(ev);
      }
    }
    const effects: string[] = [];
    if (events.length) {
      const adapters = buildAdapters(new PrismaAutomationDb(this.db));
      const sink: AutomationLogSink = rule.id ? this.sink() : { write: async () => {} };
      for (const ev of events) {
        const entries = await runRules([{ ...draft, id: rule.id ?? 'preview' }], ev, adapters, sink, { dryRun: true });
        for (const e of entries) for (const f of e.effects) effects.push(`${f.ok ? '' : '[would fail] '}${f.summary}`);
      }
    }
    return { records: records.length, matched, sampled: events.length, effects };
  }
}
