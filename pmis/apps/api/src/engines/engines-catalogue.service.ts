import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { DEPENDENCY_TYPES, GRAPH_LIMITS, analyseGraph, graphImpact } from './graph';
import { ESIGN_STATES, ESIGN_TRANSITIONS, SLOT_OWNER_KINDS, slotIsGlobal } from './document-esign';
import { orchestrationView, type JobState } from './orchestration';

const graphBody = z.object({
  nodes: z.array(z.object({ id: z.string().trim().min(1).max(200), duration: z.number().min(0).max(36500).optional() }).strict()).max(GRAPH_LIMITS.maxNodes),
  edges: z.array(z.object({
    from: z.string().trim().min(1).max(200), to: z.string().trim().min(1).max(200),
    type: z.enum(DEPENDENCY_TYPES).optional(), lag: z.number().min(-3650).max(3650).optional(),
  }).strict()).max(GRAPH_LIMITS.maxEdges),
  impact_from: z.string().trim().min(1).max(200).optional(),
  impact_direction: z.enum(['downstream', 'upstream']).optional(),
}).strict();

/**
 * Package I — the unified engines read/validate doors.
 *
 * Relations: ONE catalogue (the register_links table, D60) and this
 * permission-filtered read door over it: a link is listed only when the
 * caller holds `view` (in some region, or all) on BOTH registers' modules,
 * so the catalogue never names a register the caller cannot open. The
 * Settings editor door (GET /settings/register-links) stays the admin
 * editing surface over the same table — one data, two doors by purpose.
 * Graph: the one dependency engine (graph.ts) as a pure validate door;
 * workflow steps (#3758), WBS (#3873) and cross-project dependencies
 * (#3915, package D) consume the same vocabulary/algorithm.
 * Documents/e-sign: the shared slot-owner and envelope-state vocabulary
 * (document-esign.ts); slots (#2082/#3366) and envelopes (#3901) are the
 * writers, this door only publishes the contract. No table, grant, role,
 * setting or permission key is added; nothing here writes or audits.
 * Orchestration: for a caller holding `view` on admin.settings the answer
 * also carries the ONE registry of every engine (orchestration.ts: layer
 * PMIS/PMO/both, triggers, links, settings door, scheduler codes, carrier)
 * joined live with job_registry/job_runs health and the automation
 * settings. Driving stays where it already lives (#3471 flows, main
 * job_registry gate, #3916 PMO ticks, #4026 state/time); this section
 * only gathers and reports — it activates nothing and stores nothing.
 */
@Injectable()
export class EnginesCatalogueService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  async catalogue(): Promise<Record<string, unknown>> {
    const pairs = await this.db.tx.$queryRaw<{ register_key: string; field_code: string; target_register: string }[]>`
      SELECT register_key, field_code, target_register FROM register_link_pairs()`;
    const defs = await this.db.tx.$queryRaw<{ register_key: string; module_key: string }[]>`
      SELECT register_key, module_key FROM register_definitions`;
    const moduleOf = new Map(defs.map((d) => [d.register_key, d.module_key]));
    const modules = [...new Set(pairs.flatMap((p) => [moduleOf.get(p.register_key), moduleOf.get(p.target_register)]).filter((m): m is string => !!m))];
    const viewable = new Map<string, boolean>();
    for (const m of modules) {
      const regions = await this.access.regions(m, 'view');
      viewable.set(m, regions === null || regions.length > 0);
    }
    const links = pairs
      .filter((p) => viewable.get(moduleOf.get(p.register_key) ?? '') && viewable.get(moduleOf.get(p.target_register) ?? ''))
      .map((p) => ({ from_register: p.register_key, field: p.field_code, to_register: p.target_register }))
      .sort((a, b) => a.from_register.localeCompare(b.from_register) || a.field.localeCompare(b.field));
    const orchestration = await this.orchestration();
    return {
      ...(orchestration ? { orchestration } : {}),
      relations: { catalogue: 'register_links', links, link_count: links.length },
      graph: { dependency_types: DEPENDENCY_TYPES, limits: GRAPH_LIMITS },
      documents: { slot_owner_kinds: SLOT_OWNER_KINDS, global_owner_kinds: SLOT_OWNER_KINDS.filter((k) => slotIsGlobal(k)) },
      esign: { states: ESIGN_STATES, transitions: ESIGN_TRANSITIONS, document_ref_kinds: ['slot', 'record', 'legacy'] },
    };
  }

  /**
   * One best-effort read inside the request transaction: a savepoint, so a
   * refused door (its own gate) rolls back to the savepoint instead of
   * poisoning the whole request transaction.
   */
  private async tryRead<T>(read: () => Promise<T>, fallback: T): Promise<T> {
    await this.db.tx.$executeRaw`SAVEPOINT engines_orchestration`;
    try {
      const out = await read();
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT engines_orchestration`;
      return out;
    } catch {
      await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT engines_orchestration`;
      await this.db.tx.$executeRaw`RELEASE SAVEPOINT engines_orchestration`;
      return fallback;
    }
  }

  /**
   * Admin-only orchestration registry + live health; null for everyone else.
   * Consumer only: scheduler state comes through the existing doors
   * (`job_registry_json()`, `log_job_runs_read()` — `job_runs` itself is
   * revoked from the application role), never a second store or a direct
   * table read. A refused run-history door (System Admin / admin.system_log
   * gate) degrades to registry-only health, flagged `job_runs_available:
   * false`; it never breaks the catalogue or hides the registry.
   */
  private async orchestration(): Promise<Record<string, unknown> | null> {
    const regions = await this.access.regions('admin.settings', 'view');
    if (!(regions === null || regions.length > 0)) return null;
    const registry = await this.tryRead(async () => {
      const rows = await this.db.tx.$queryRaw<{ r: { items?: { code: string; is_active: boolean; cadence: string }[] } }[]>`
        SELECT job_registry_json() AS r`;
      return rows[0]?.r?.items ?? [];
    }, [] as { code: string; is_active: boolean; cadence: string }[]);
    const runs = await this.tryRead(async () => {
      const rows = await this.db.tx.$queryRaw<{ name: string; started_at: Date | string; error: string | null }[]>`
        SELECT name, started_at, error FROM log_job_runs_read('{}'::jsonb, 200) ORDER BY started_at DESC`;
      return rows;
    }, null as { name: string; started_at: Date | string; error: string | null }[] | null);
    const runOf = new Map<string, { name: string; started_at: Date | string; error: string | null }>();
    for (const r of runs ?? []) if (!runOf.has(r.name)) runOf.set(r.name, r);
    const jobStates: JobState[] = registry.map((j) => ({
      code: j.code, is_active: j.is_active, cadence: j.cadence,
      last_run_at: runOf.get(j.code) ? new Date(runOf.get(j.code)!.started_at).toISOString() : null,
      last_error: !!runOf.get(j.code)?.error,
    }));
    const present = await this.tryRead(async () => {
      const rows = await this.db.tx.$queryRaw<{ flows: boolean; ticks: boolean; cfg: unknown }[]>`
        SELECT to_regclass('public.automation_flows') IS NOT NULL AS flows,
               to_regclass('public.pmo_ticks') IS NOT NULL AS ticks,
               (SELECT value FROM settings WHERE key = 'automation.orchestration') AS cfg`;
      return rows[0] ?? null;
    }, null as { flows: boolean; ticks: boolean; cfg: unknown } | null);
    return orchestrationView(jobStates, {
      automation_settings: present?.cfg ?? null,
      automation_flows_present: !!present?.flows,
      pmo_ticks_present: !!present?.ticks,
      job_runs_available: runs !== null,
    });
  }

  validateGraph(raw: unknown): Record<string, unknown> {
    const b = parse(graphBody, raw);
    const result = analyseGraph(b.nodes, b.edges);
    if (!b.impact_from) return { ...result };
    if (!b.nodes.some((n) => n.id === b.impact_from)) {
      return { ...result, ok: false, errors: [...result.errors, `unknown_impact_from:${b.impact_from}`] };
    }
    return {
      ...result,
      impact: graphImpact(b.nodes, b.edges, b.impact_from, b.impact_direction ?? 'downstream'),
    };
  }
}
