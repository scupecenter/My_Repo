import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { mapDbError } from '../common/db-errors';
import { problems } from '../common/problem';
import { DbService } from '../db/db.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { AccessService } from '../access/access.service';

type Probe = { table?: string; fn?: string };
type ModuleDef = { key: string; title: string; pr: number; migration: number | null; probes: Probe[]; note: string };
type LinkDef = { key: string; from: string; to: string; via: string; flow: Prisma.Sql };

/**
 * PMO-15 (migration 9614): the integration wiring of the PMO. The module and link tables below are
 * the wiring map, verified against the live trees of the thirteen sibling PRs read on 2026-12-11
 * (files lists + migration SQL of #3870, #3863, #3871, #3868, #3869, #3873, #3872, #3862, #3874,
 * #3866, #3864, #3867, #3865). A module is verified only when every one of its probes exists in
 * this database (to_regclass / to_regprocedure); a link is verified only when both of its ends are
 * verified AND its flow query runs (flow_proven): the flow counts the rows flowing between the ends
 * (flow_rows), so a reconciliation run distinguishes 'path proven, 0 rows flowing' from 'N rows
 * flowing'. The flow queries run as the API role, so flow_rows counts the rows that role can see
 * (RLS applies); flow_proven is the structural proof. With none of the siblings merged every module
 * reports pending with the missing probe as evidence — the status never claims a wiring that is only
 * a promise. Connector state is stored in pmo_connectors and changed only through the
 * guarded, audited writer pmo_connector_update_state; the catalogue derives each
 * connector's effective state from its live probe until an admin sets one explicitly.
 * The PMO type is a setting owned by PMO-13; nothing here gates on it.
 */
export const PMO_MODULES: ModuleDef[] = [
  { key: 'entry', title: 'PMO entry + portfolio dashboard', pr: 3870, migration: 11614, probes: [{ fn: 'portfolio_insight_json()' }, { fn: 'portfolio_exceptions_json()' }], note: 'The entry page and portfolio dashboard read the portfolio insight and exception functions of the merged entry carrier.' },
  { key: 'demand', title: 'Intake + scoring + funding + scenarios', pr: 3863, migration: 9612, probes: [{ table: 'pmo_demands' }, { table: 'pmo_demand_scores' }, { table: 'pmo_funding_scenarios' }], note: 'Demand rows carry the site; scores and funding scenarios hang off the demand.' },
  { key: 'gates', title: 'Stage gates + decision rights + maturity ladder', pr: 3871, migration: 9795, probes: [{ table: 'pmo_stage_gate_definitions' }, { table: 'pmo_stage_gate_decisions' }], note: 'Gate decisions carry the project/site and the linked goal (OKRs, merged #3139).' },
  { key: 'allocation', title: 'Allocation + skills + levelling + request-and-commit', pr: 3868, migration: 9647, probes: [{ table: 'pmo_allocations' }, { table: 'pmo_allocation_simulations' }], note: 'Allocations are per site and skill; simulations are journal rows.' },
  { key: 'risk', title: 'Cross-project risk response + aggregation', pr: 3869, migration: 9794, probes: [{ table: 'pmo_risk_responses' }, { table: 'pmo_risk_exposure_snapshots' }], note: 'Responses hang off the risk registers on main; snapshots aggregate per site.' },
  { key: 'wbs', title: 'WBS + what-if + resource-levelled scheduling', pr: 3873, migration: 9648, probes: [{ table: 'pmo_wbs_nodes' }, { table: 'pmo_wbs_dependencies' }, { table: 'pmo_schedule_runs' }], note: 'WBS nodes are per site; schedule runs are journal rows that never write the plan.' },
  { key: 'finance', title: 'Finance (funding + currencies + CapEx/OpEx + ledger)', pr: 3872, migration: 9613, probes: [{ table: 'pmo_funding_sources' }, { table: 'pmo_ledger_entries' }, { table: 'pmo_fx_rates' }], note: 'Funding sources feed disbursements; ledger entries reconcile against them.' },
  { key: 'reports', title: 'Reports (metrics dictionary + OData v4 + scheduled)', pr: 3874, migration: 9649, probes: [{ table: 'pmo_report_runs' }, { fn: 'pmo_reports_state()' }], note: 'Report runs are journal rows; the metrics dictionary and OData datasets read the shared report scope.' },
  { key: 'exports', title: 'Export (site PDF package + bulk export)', pr: 3866, migration: 9630, probes: [{ fn: 'pmo_export_settings_json()' }], note: 'Settings only (key pmo_exports): no table; the package reads the report scope.' },
  { key: 'benefits', title: 'Benefits realization (BRM)', pr: 3864, migration: 9628, probes: [{ fn: 'benefits_realization_rules()' }], note: 'Generic registers (benefits_realization, benefit_reviews) on the 0019 framework: no new table; the row triggers are the probe.' },
  { key: 'contracts', title: 'Contract lifecycle', pr: 3867, migration: 9636, probes: [{ table: 'pmo_contracts' }, { table: 'pmo_contract_events' }], note: 'Contracts are per site; events are the lifecycle journal (expiry, renewal).' },
  { key: 'pmo_type', title: 'PMO type + admin settings', pr: 3865, migration: 9629, probes: [{ fn: 'pmo_type_get()' }, { fn: 'pmo_types_all()' }], note: 'The type is the settings key pmo.type (default controlling); every module reads it, none hard-codes it.' },
  { key: 'erp_silence', title: 'ERP verification fixes (alert muting)', pr: 3862, migration: 9793, probes: [{ table: 'integration_links' }, { fn: 'integration_links_json()' }], note: 'The ERP link table (9569) is the probe; the silence enforcement is migration 9793 on top of it.' },
];

export const PMO_LINKS: LinkDef[] = [
  // The flow of each link, as a count query joining both ends on the shared site key (the join columns
  // were verified against the live migration SQL of the thirteen siblings, 2026-12-12). The entry end is
  // Web-only, so its flow proves the intake it opens; the exports and pmo_type ends are settings-only,
  // so their flows prove the settings function they read (pmo_types_all needs no admin right, unlike
  // pmo_type_get). The WBS nodes carry no cost class and the ledger entries no site key, so the wbs->finance
  // flow joins on the site cost class (pmo_budget_cost_class, 9613); the risk->reports flow asks the reports
  // scope itself (pmo_in_scope_site, 9649) whether a snapshot site is in scope.
  { key: 'entry->demand', from: 'entry', to: 'demand', via: 'The entry page opens the intake of the picked project/site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_demands` },
  { key: 'demand->gates', from: 'demand', to: 'gates', via: 'An approved demand enters the first stage gate (idea) of the same site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_demands d JOIN pmo_stage_gate_decisions g ON g.subject_kind = 'site' AND g.subject_id = d.site_id WHERE d.status = 'accepted' AND g.gate_key = 'idea' AND g.decision = 'go'` },
  { key: 'gates->allocation', from: 'gates', to: 'allocation', via: 'A gate decision to go releases the allocation request of the same site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_stage_gate_decisions g JOIN pmo_allocations a ON a.site_id = g.subject_id WHERE g.subject_kind = 'site' AND g.decision = 'go' AND a.status = 'committed'` },
  { key: 'allocation->wbs', from: 'allocation', to: 'wbs', via: 'Committed allocations feed the WBS effort and skill of the same site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_allocations a JOIN pmo_wbs_nodes w ON w.site_id = a.site_id AND w.skill_code = a.skill_code WHERE a.status = 'committed' AND w.removed_at IS NULL` },
  { key: 'wbs->finance', from: 'wbs', to: 'finance', via: 'WBS work packages carry the cost class the finance ledger reconciles.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_wbs_nodes w JOIN pmo_budget_cost_class b ON b.scope = 'site' AND b.ref = w.site_id WHERE w.removed_at IS NULL` },
  { key: 'finance->risk', from: 'finance', to: 'risk', via: 'Funding and ledger gaps surface as cross-project risk exposure.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_funding_sources f JOIN pmo_risk_exposure_snapshots s ON s.scope = 'site' AND s.site_id = f.site_id` },
  { key: 'risk->reports', from: 'risk', to: 'reports', via: 'Risk exposure snapshots feed the metrics dictionary and the scheduled reports.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_risk_exposure_snapshots s WHERE s.scope = 'site' AND s.site_id IS NOT NULL AND public.pmo_in_scope_site(s.site_id, NULL)` },
  { key: 'reports->exports', from: 'reports', to: 'exports', via: 'A scheduled report run is what the site PDF package exports.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_report_runs r WHERE public.pmo_export_settings_json() IS NOT NULL` },
  { key: 'exports->contracts', from: 'exports', to: 'contracts', via: 'The exported package carries the contract state (expiry, renewal) of the site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_contracts c WHERE c.site_id IS NOT NULL AND public.pmo_export_settings_json() IS NOT NULL` },
  { key: 'contracts->benefits', from: 'contracts', to: 'benefits', via: 'A contract delivers the benefits registered against the same site.', flow: Prisma.sql`SELECT count(*)::int AS n FROM pmo_contracts c JOIN register_records r ON r.register_key = 'benefits_realization' AND r.site_id = c.site_id AND r.is_current AND r.state <> 'voided' WHERE c.site_id IS NOT NULL` },
  { key: 'benefits->pmo_type', from: 'benefits', to: 'pmo_type', via: 'Benefit reviews follow the governance of the current PMO type setting.', flow: Prisma.sql`SELECT count(*)::int AS n FROM register_records r WHERE r.register_key = 'benefit_reviews' AND r.is_current AND r.state <> 'voided' AND jsonb_array_length(public.pmo_types_all()) = 4` },
];

export type WiringStatus = 'verified' | 'pending' | 'missing' | 'error';

export type ConnectorRow = {
  key: string; display_name_en: string; display_name_ar: string; state: string; health: string;
  error_code: string | null; error_message: string | null;
  [k: string]: unknown;
};

/**
 * A connector is a gap when it carries an error, is paused or down, or its
 * health is anything but ok — even with no error_code recorded. Pausing an
 * active connector without an error must still surface in gaps/error-states.
 */
export const connectorIsGap = (c: { state: string; health: string; error_code: string | null }): boolean =>
  Boolean(c.error_code) || c.state === 'paused' || c.state === 'down' || c.health !== 'ok';

/**
 * The dashboard (ERP screens) connector is manual: while it is unconfirmed its
 * error is the missing ERP contract, not an unmerged dependency. Normalised
 * here so every surface (connectors, wiring, error-states) agrees.
 */
export const normalizeConnector = <T extends ConnectorRow>(c: T): T =>
  c.key === 'dashboard' && c.state === 'pending' && c.error_code === 'unmerged_dependency'
    ? { ...c, error_code: 'missing_erp_contract' }
    : c;

@Injectable()
export class PmoIntegrationService {
  constructor(private readonly db: DbService, private readonly limiter: RateLimiter, private readonly access: AccessService) {}

  /** A verify run writes journal rows; cap it per user so it cannot be used to exhaust the database. */
  private async limit(auth: AuthContext): Promise<void> {
    const wait = await this.limiter.hit(`pmo-integration-verify:${auth.user.id}`, 10, 60_000);
    if (wait) throw problems.rateLimited(wait);
  }

  async connectors(): Promise<unknown> {
    const rows = (await this.call(Prisma.sql`SELECT pmo_connectors_json() AS j`)) as ConnectorRow[];
    return (rows ?? []).map(normalizeConnector);
  }

  /** The verification journal, newest first: a verify run can be read back. */
  async wiringChecks(): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<Record<string, unknown>[]>(
      Prisma.sql`SELECT id::text AS id, checked_at, checked_by, kind, item_key, status, detail, evidence
                 FROM public.pmo_wiring_checks ORDER BY checked_at DESC, kind, item_key LIMIT 100`);
    return { items: rows };
  }

  /**
   * Change one connector state through the guarded, audited writer. Needs admin.settings
   * edit (role permission; the database writer additionally requires all-regions
   * membership scope), a reason, and validated state/health/error sets. An active and
   * healthy connector carries no error.
   */
  async updateConnector(key: string, body: unknown): Promise<unknown> {
    await this.access.requireAdmin('admin.settings', 'edit');
    const b = (body ?? {}) as { state?: unknown; health?: unknown; error_code?: unknown; error_message?: unknown; reason?: unknown };
    const errors: { path: string; code: string; message: string }[] = [];
    const states = ['pending', 'active', 'paused', 'down', 'not_configured'];
    const healths = ['ok', 'degraded', 'down', 'unknown'];
    const codes = ['unmerged_dependency', 'connector_down', 'missing_erp_contract', 'data_unavailable', 'not_configured'];
    if (typeof b.state !== 'string' || !states.includes(b.state)) errors.push({ path: '/state', code: 'invalid', message: 'Unknown connector state.' });
    if (typeof b.health !== 'string' || !healths.includes(b.health)) errors.push({ path: '/health', code: 'invalid', message: 'Unknown connector health.' });
    if (b.error_code !== undefined && b.error_code !== null && (typeof b.error_code !== 'string' || !codes.includes(b.error_code))) {
      errors.push({ path: '/error_code', code: 'invalid', message: 'Unknown connector error code.' });
    }
    if (b.state === 'active' && b.health === 'ok' && b.error_code) {
      errors.push({ path: '/error_code', code: 'invalid', message: 'An active and healthy connector carries no error.' });
    }
    if (b.error_code && (typeof b.error_message !== 'string' || b.error_message.trim() === '')) {
      errors.push({ path: '/error_message', code: 'required', message: 'An error message is required with an error code.' });
    }
    if (typeof b.reason !== 'string' || b.reason.trim().length < 3 || b.reason.trim().length > 500) {
      errors.push({ path: '/reason', code: 'required', message: 'A reason of 3 to 500 characters is required.' });
    }
    if (errors.length > 0) throw problems.validation(errors);
    const updated = (await this.call(Prisma.sql`SELECT pmo_connector_update_state(${key}::text, ${b.state as string}::text, ${b.health as string}::text, ${(b.error_code ?? null) as string | null}::text, ${(b.error_message ?? null) as string | null}::text, ${(b.reason as string).trim()}::text) AS j`)) as ConnectorRow;
    return updated ? normalizeConnector(updated) : updated;
  }

  async wiring(): Promise<unknown> {
    return this.buildStatus();
  }

  async errorStates(): Promise<unknown> {
    const status = await this.buildStatus() as { modules: { key: string; title: string; pr: number; status: WiringStatus; detail: string }[]; links: { key: string; status: WiringStatus; detail: string }[]; connectors: ConnectorRow[]; gaps: number };
    const moduleErrors = status.modules
      .filter((m) => m.status !== 'verified')
      .map((m) => ({ scope: 'module', key: m.key, title: m.title, code: m.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: m.detail, pr: m.pr }));
    const linkErrors = status.links
      .filter((l) => l.status !== 'verified')
      .map((l) => ({ scope: 'link', key: l.key, title: l.key, code: l.status === 'pending' ? 'unmerged_dependency' : 'data_unavailable', message: l.detail, pr: null }));
    const connectorErrors = status.connectors
      .filter(connectorIsGap)
      .map((c) => ({
        scope: 'connector', key: c.key, title: c.display_name_en, title_ar: c.display_name_ar,
        code: c.error_code ?? (c.state === 'down' || c.health === 'down' ? 'connector_down' : 'data_unavailable'),
        message: c.error_message ?? `Connector is ${c.state} with health ${c.health}.`,
        pr: null,
      }));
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
    const connectors = (((await this.call(Prisma.sql`SELECT pmo_connectors_json() AS j`)) as ConnectorRow[]) ?? []).map(normalizeConnector);
    const modules = PMO_MODULES.map((m) => {
      const missing = m.probes.filter((p) => (p.table ? !tablePresent[p.table] : !fnPresent[p.fn as string]));
      const present = m.probes.length - missing.length;
      if (missing.length === 0) {
        return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'verified' as WiringStatus, detail: `All ${m.probes.length} probes exist in this database.`, evidence: m.probes.map((p) => p.table ?? p.fn).join(', ') };
      }
      if (present === 0) {
        return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'pending' as WiringStatus, detail: `None of its ${m.probes.length} probes exist in this database yet.`, evidence: `Missing: ${missing.map((p) => p.table ?? p.fn).join(', ')}` };
      }
      return { key: m.key, title: m.title, pr: m.pr, migration: m.migration, status: 'missing' as WiringStatus, detail: `Partly present (${present} of ${m.probes.length} probes): a complete module must have all of them.`, evidence: `Missing: ${missing.map((p) => p.table ?? p.fn).join(', ')}` };
    });
    const byKey = new Map(modules.map((m) => [m.key, m.status]));
    const links: { key: string; from: string; to: string; via: string; status: WiringStatus; detail: string; evidence: string; flow_proven: boolean; flow_rows: number | null }[] = [];
    for (const l of PMO_LINKS) {
      const from = byKey.get(l.from) as WiringStatus;
      const to = byKey.get(l.to) as WiringStatus;
      const base = { key: l.key, from: l.from, to: l.to, via: l.via };
      if (from !== 'verified' || to !== 'verified') {
        if (from === 'missing' || to === 'missing') {
          links.push({ ...base, status: 'missing' as WiringStatus, detail: `One end is partly present (${l.from}: ${from}, ${l.to}: ${to}).`, evidence: `${l.from}: ${from}; ${l.to}: ${to}`, flow_proven: false, flow_rows: null as number | null });
        } else {
          links.push({ ...base, status: 'pending' as WiringStatus, detail: `Waiting on the unverified end (${l.from}: ${from}, ${l.to}: ${to}).`, evidence: `${l.from}: ${from}; ${l.to}: ${to}`, flow_proven: false, flow_rows: null as number | null });
        }
        continue;
      }
      // Both ends exist: the link is verified only when its flow query runs. The query counts the rows
      // flowing between the ends, so a reconciliation run distinguishes 'path proven, 0 rows flowing'
      // from 'N rows flowing'. A flow that cannot run (a join the database refuses) leaves the link
      // pending with the failure as evidence, never verified on existence alone.
      // A flow query the database refuses (e.g. no SELECT right on a sibling table) aborts the
      // surrounding transaction in PostgreSQL; run it behind a savepoint and roll back to it on
      // failure so the verify journal insert that follows still works in the same transaction.
      await this.db.tx.$executeRaw(Prisma.sql`SAVEPOINT pmo_flow`);
      try {
        const rows = await this.db.tx.$queryRaw<{ n: number }[]>(l.flow);
        await this.db.tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT pmo_flow`);
        const n = Number(rows[0]?.n ?? 0);
        links.push({ ...base, status: 'verified' as WiringStatus, detail: `Both ends exist in this database; the flow query ran and found ${n} flowing row(s).`, evidence: `${l.from} verified; ${l.to} verified; flow_rows: ${n}`, flow_proven: true, flow_rows: n });
      } catch (e) {
        await this.db.tx.$executeRaw(Prisma.sql`ROLLBACK TO SAVEPOINT pmo_flow`);
        await this.db.tx.$executeRaw(Prisma.sql`RELEASE SAVEPOINT pmo_flow`);
        const msg = (e instanceof Error ? e.message : String(e)).slice(0, 200);
        links.push({ ...base, status: 'pending' as WiringStatus, detail: `Both ends exist but the flow query failed: ${msg}`, evidence: `${l.from} verified; ${l.to} verified; flow error: ${msg}`, flow_proven: false, flow_rows: null as number | null });
      }
    }
    const gaps = modules.filter((m) => m.status !== 'verified').length + links.filter((l) => l.status !== 'verified').length
      + connectors.filter(connectorIsGap).length;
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
    // Probes carry the full signature (name()); to_regproc takes a bare name and would
    // never match a signature, so the signature-aware to_regprocedure is required here.
    if (sigs.length === 0) return {};
    const values = sigs.map((s) => Prisma.sql`(${s})`);
    const rows = await this.db.tx.$queryRaw<{ probe: string; present: boolean }[]>(
      Prisma.sql`SELECT v.probe AS probe, (to_regprocedure('public.' || v.probe) IS NOT NULL) AS present FROM (VALUES ${Prisma.join(values)}) AS v(probe)`);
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
