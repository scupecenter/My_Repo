import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';

const updateSchema = z.object({
  state: z.enum(['pending', 'active', 'paused', 'down', 'not_configured']),
  health: z.enum(['ok', 'degraded', 'down', 'unknown']),
  error_code: z.enum(['unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured']).nullable().optional(),
  error_message: z.string().max(500).nullable().optional(),
  reason: z.string().min(1).max(500),
}).strict();

type Probe = { table?: string; fn?: string };
type ModuleDef = { key: string; title: string; pr: number; migration: number | null; probes: Probe[]; note: string };
type LinkDef = { key: string; from: string; to: string; via: string };

/**
 * PMO-15 (migration 9614): the integration wiring of the PMO. The module and link tables below are
 * the wiring map, verified against the live trees of the thirteen sibling PRs read on 2026-12-11
 * (files lists + migration SQL of #3870, #3863, #3871, #3868, #3869, #3873, #3872, #3862, #3874,
 * #3866, #3864, #3867, #3865). A module is verified only when every one of its probes exists in
 * this database (to_regclass / to_regproc); a link is verified only when both of its ends are
 * verified. With none of the siblings merged every module reports pending with the missing probe
 * as evidence — the status never claims a wiring that is only a promise. The PMO type is a setting
 * owned by PMO-13; nothing here gates on it.
 */
export const PMO_MODULES: ModuleDef[] = [
  { key: 'entry', title: 'PMO entry + portfolio dashboard', pr: 3870, migration: null, probes: [], note: 'Web only (Pmo.tsx, api/pmo.ts): no database object to probe; verify by opening the PMO entry page after #3870 merges.' },
  { key: 'demand', title: 'Intake + scoring + funding + scenarios', pr: 3863, migration: 9612, probes: [{ table: 'pmo_demands' }, { table: 'pmo_demand_scores' }, { table: 'pmo_funding_scenarios' }], note: 'Demand rows carry the site; scores and funding scenarios hang off the demand.' },
  { key: 'gates', title: 'Stage gates + decision rights + maturity ladder', pr: 3871, migration: 9795, probes: [{ table: 'pmo_stage_gate_definitions' }, { table: 'pmo_stage_gate_decisions' }], note: 'Gate decisions carry the project/site and the linked goal (OKRs, merged #3139).' },
  { key: 'allocation', title: 'Allocation + skills + levelling + request-and-commit', pr: 3868, migration: 9612, probes: [{ table: 'pmo_allocations' }, { table: 'pmo_allocation_simulations' }], note: 'Allocations are per site and skill; simulations are journal rows.' },
  { key: 'risk', title: 'Cross-project risk response + aggregation', pr: 3869, migration: 9794, probes: [{ table: 'pmo_risk_responses' }, { table: 'pmo_risk_exposure_snapshots' }], note: 'Responses hang off the risk registers on main; snapshots aggregate per site.' },
  { key: 'wbs', title: 'WBS + what-if + resource-levelled scheduling', pr: 3873, migration: 9613, probes: [{ table: 'pmo_wbs_nodes' }, { table: 'pmo_wbs_dependencies' }, { table: 'pmo_schedule_runs' }], note: 'WBS nodes are per site; schedule runs are journal rows that never write the plan.' },
  { key: 'finance', title: 'Finance (funding + currencies + CapEx/OpEx + ledger)', pr: 3872, migration: 9613, probes: [{ table: 'pmo_funding_sources' }, { table: 'pmo_ledger_entries' }, { table: 'pmo_fx_rates' }], note: 'Funding sources feed disbursements; ledger entries reconcile against them.' },
  { key: 'reports', title: 'Reports (metrics dictionary + OData v4 + scheduled)', pr: 3874, migration: 9794, probes: [{ table: 'pmo_report_runs' }, { fn: 'pmo_reports_state()' }], note: 'Report runs are journal rows; the metrics dictionary and OData datasets read the shared report scope.' },
  { key: 'exports', title: 'Export (site PDF package + bulk export)', pr: 3866, migration: 9612, probes: [{ fn: 'pmo_export_settings_json()' }], note: 'Settings only (key pmo_exports): no table; the package reads the report scope.' },
  { key: 'benefits', title: 'Benefits realization (BRM)', pr: 3864, migration: 9612, probes: [{ fn: 'benefits_realization_rules()' }], note: 'Generic registers (benefits_realization, benefit_reviews) on the 0019 framework: no new table; the row triggers are the probe.' },
  { key: 'contracts', title: 'Contract lifecycle', pr: 3867, migration: 9612, probes: [{ table: 'pmo_contracts' }, { table: 'pmo_contract_events' }], note: 'Contracts are per site; events are the lifecycle journal (expiry, renewal).' },
  { key: 'pmo_type', title: 'PMO type + admin settings', pr: 3865, migration: 9612, probes: [{ fn: 'pmo_type_get()' }, { fn: 'pmo_types_all()' }], note: 'The type is the settings key pmo.type (default controlling); every module reads it, none hard-codes it.' },
  { key: 'erp_silence', title: 'ERP verification fixes (alert muting)', pr: 3862, migration: 9793, probes: [{ table: 'integration_links' }], note: 'The ERP link table (9569) is the probe; the silence enforcement is migration 9793 on top of it.' },
];

export const PMO_LINKS: LinkDef[] = [
  { key: 'entry->demand', from: 'entry', to: 'demand', via: 'The entry page opens the intake of the picked project/site.' },
  { key: 'demand->gates', from: 'demand', to: 'gates', via: 'An approved demand enters the first stage gate (idea) of the same site.' },
  { key: 'gates->allocation', from: 'gates', to: 'allocation', via: 'A gate decision to go releases the allocation request of the same site.' },
  { key: 'allocation->wbs', from: 'allocation', to: 'wbs', via: 'Committed allocations feed the WBS effort and skill of the same site.' },
  { key: 'wbs->finance', from: 'wbs', to: 'finance', via: 'WBS work packages carry the cost class the finance ledger reconciles.' },
  { key: 'finance->risk', from: 'finance', to: 'risk', via: 'Funding and ledger gaps surface as cross-project risk exposure.' },
  { key: 'risk->reports', from: 'risk', to: 'reports', via: 'Risk exposure snapshots feed the metrics dictionary and the scheduled reports.' },
  { key: 'reports->exports', from: 'reports', to: 'exports', via: 'A scheduled report run is what the site PDF package exports.' },
  { key: 'exports->contracts', from: 'exports', to: 'contracts', via: 'The exported package carries the contract state (expiry, renewal) of the site.' },
  { key: 'contracts->benefits', from: 'contracts', to: 'benefits', via: 'A contract delivers the benefits registered against the same site.' },
  { key: 'benefits->pmo_type', from: 'benefits', to: 'pmo_type', via: 'Benefit reviews follow the governance of the current PMO type setting.' },
];

export type WiringStatus = 'verified' | 'pending' | 'missing' | 'error';

@Injectable()
export class PmoIntegrationService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter) {}

  /** A verify run writes journal rows; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`pmo-integration-verify:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async connectors(): Promise<unknown> {
    return this.call(Prisma.sql`SELECT pmo_connectors_json() AS j`);
  }

  async updateConnector(key: string, body: unknown): Promise<unknown> {
    const b = parse(updateSchema, body ?? {});
    return this.call(Prisma.sql`SELECT pmo_connector_update_state(${key}::text, ${b.state}::text, ${b.health}::text,
      ${b.error_code ?? null}::text, ${b.error_message ?? null}::text, ${b.reason}::text) AS j`);
  }

  async wiring(): Promise<unknown> {
    return this.buildStatus();
  }

  async errorStates(): Promise<unknown> {
    const status = await this.buildStatus() as { modules: { key: string; title: string; pr: number; status: WiringStatus; detail: string }[]; links: { key: string; status: WiringStatus; detail: string }[]; connectors: { key: string; display_name_en: string; state: string; health: string; error_code: string | null; error_message: string | null }[]; gaps: number };
    const moduleErrors = status.modules
      .filter((m) => m.status !== 'verified')
      .map((m) => ({ scope: 'module', key: m.key, title: m.title, code: m.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: m.detail, pr: m.pr }));
    const linkErrors = status.links
      .filter((l) => l.status !== 'verified')
      .map((l) => ({ scope: 'link', key: l.key, title: l.key, code: l.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: l.detail, pr: null }));
    const connectorErrors = status.connectors
      .filter((c) => c.error_code)
      .map((c) => ({ scope: 'connector', key: c.key, title: c.display_name_en, code: c.error_code, message: c.error_message, pr: null }));
    const errors = [...moduleErrors, ...linkErrors, ...connectorErrors];
    return {
      unavailable: errors.length > 0,
      dashboard_rule: 'Show data-unavailable, never zero, for any module, link or connector that is not verified.',
      gaps: status.gaps,
      errors,
    };
  }

  async verify(auth: AuthContext): Promise<unknown> {
    await this.limit(auth);
    const status = await this.buildStatus() as { modules: { key: string; status: WiringStatus; detail: string; evidence: string }[]; links: { key: string; status: WiringStatus; detail: string; evidence: string }[] };
    const rows = [
      ...status.modules.map((m) => ({ kind: 'module', key: m.key, status: m.status, detail: m.detail, evidence: m.evidence })),
      ...status.links.map((l) => ({ kind: 'link', key: l.key, status: l.status, detail: l.detail, evidence: l.evidence })),
    ];
    try {
      const values = rows.map((r) => Prisma.sql`(${r.kind}::text, ${r.key}::text, ${r.status}::text, ${r.detail}::text, ${r.evidence}::text, ${auth.user.id}::text)`);
      await this.db.tx.$executeRaw(Prisma.sql`INSERT INTO public.pmo_wiring_checks (kind, item_key, status, detail, evidence, checked_by) VALUES ${Prisma.join(values)}`);
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
    return status;
  }

  private async buildStatus(): Promise<unknown> {
    const tables = [...new Set(PMO_MODULES.flatMap((m) => m.probes.filter((p) => p.table).map((p) => p.table as string)))];
    const fns = [...new Set(PMO_MODULES.flatMap((m) => m.probes.filter((p) => p.fn).map((p) => p.fn as string)))];
    const tablePresent = await this.probeTables(tables);
    const fnPresent = await this.probeFunctions(fns);
    const connectors = (await this.call(Prisma.sql`SELECT pmo_connectors_json() AS j`)) as { key: string; state: string; health: string; error_code: string | null; error_message: string | null }[];
    const modules = PMO_MODULES.map((m) => {
      if (m.probes.length === 0) {
        return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'pending' as WiringStatus, detail: `PR #${m.pr} is open; this module has no database object to probe.`, evidence: m.note };
      }
      const missing = m.probes.filter((p) => (p.table ? !tablePresent[p.table] : !fnPresent[p.fn as string]));
      const present = m.probes.length - missing.length;
      if (missing.length === 0) {
        return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'verified' as WiringStatus, detail: `All ${m.probes.length} probes exist in this database.`, evidence: m.probes.map((p) => p.table ?? p.fn).join(', ') };
      }
      if (present === 0) {
        return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'pending' as WiringStatus, detail: `PR #${m.pr} is open and unmerged: none of its ${m.probes.length} probes exist yet.`, evidence: `Missing: ${missing.map((p) => p.table ?? p.fn).join(', ')}` };
      }
      return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'missing' as WiringStatus, detail: `PR #${m.pr} is partly present (${present} of ${m.probes.length} probes): a merged PR must have all of them.`, evidence: `Missing: ${missing.map((p) => p.table ?? p.fn).join(', ')}` };
    });
    const byKey = new Map(modules.map((m) => [m.key, m.status]));
    const links = PMO_LINKS.map((l) => {
      const from = byKey.get(l.from) as WiringStatus;
      const to = byKey.get(l.to) as WiringStatus;
      if (from === 'verified' && to === 'verified') {
        return { key: l.key, from: l.from, to: l.to, via: l.via, status: 'verified' as WiringStatus, detail: 'Both ends exist in this database.', evidence: `${l.from} verified; ${l.to} verified` };
      }
      if (from === 'missing' || to === 'missing') {
        return { key: l.key, from: l.from, to: l.to, via: l.via, status: 'missing' as WiringStatus, detail: `One end is partly present (${l.from}: ${from}, ${l.to}: ${to}).`, evidence: `${l.from}: ${from}; ${l.to}: ${to}` };
      }
      return { key: l.key, from: l.from, to: l.to, via: l.via, status: 'pending' as WiringStatus, detail: `Waiting on the unmerged end (${l.from}: ${from}, ${l.to}: ${to}).`, evidence: `${l.from}: ${from}; ${l.to}: ${to}` };
    });
    const gaps = modules.filter((m) => m.status !== 'verified').length + links.filter((l) => l.status !== 'verified').length
      + connectors.filter((c) => c.error_code).length;
    return { checked_at: new Date().toISOString(), modules, links, connectors, gaps };
  }

  private async probeTables(names: string[]): Promise<Record<string, boolean>> {
    if (names.length === 0) return {};
    const values = names.map((n) => Prisma.sql`(${n})`);
    const rows = await this.db.tx.$queryRaw<{ probe: string; present: boolean }[]>(
      Prisma.sql`SELECT v.probe AS probe, (to_regclass('public.' || v.probe) IS NOT NULL) AS present FROM (VALUES ${Prisma.join(values)}) AS v(probe)`);
    return Object.fromEntries(rows.map((r) => [r.probe, r.present]));
  }

  private async probeFunctions(sigs: string[]): Promise<Record<string, boolean>> {
    if (sigs.length === 0) return {};
    const values = sigs.map((s) => Prisma.sql`(${s})`);
    const rows = await this.db.tx.$queryRaw<{ probe: string; present: boolean }[]>(
      Prisma.sql`SELECT v.probe AS probe, (to_regproc('public.' || v.probe) IS NOT NULL) AS present FROM (VALUES ${Prisma.join(values)}) AS v(probe)`);
    return Object.fromEntries(rows.map((r) => [r.probe, r.present]));
  }

  private async call(sql: Prisma.Sql): Promise<unknown> {
    try {
      const rows = await this.db.tx.$queryRaw<{ j: unknown }[]>(sql);
      return rows[0]?.j ?? null;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }
}
