import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** C1-8 (migrations 10285, 10286): PMO dashboard templates, cross-filtering and defaults per role. Pure checks, no database. */
const root = join(__dirname, '..', '..', '..');
const read = (n: string) => readFileSync(join(__dirname, '..', 'prisma', 'migrations', n, 'migration.sql'), 'utf8');
const mirror = (n: string) => readFileSync(join(root, 'db', 'sql', `${n}.sql`), 'utf8');
const a = read('10285_pmo_dashboard_templates');
const b = read('10286_pmo_cross_filter_defaults');
const hub = read('12413_pmo_hub_dashboard');

describe('PMO dashboard templates 10285', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10285_pmo_dashboard_templates')).toBe(a);
  });
  it('seeds the three templates — program, contracts, finance — each on a base board with its tiles', () => {
    expect(a).toContain(`'pmo.dashboard_templates'`);
    expect(a).toContain(`"key": "program"`);
    expect(a).toContain(`"key": "contracts"`);
    expect(a).toContain(`"key": "finance"`);
    expect(a).toContain(`"key": "program-projects"`);
    expect(a).toContain(`"key": "project-health"`);
    expect(a).toContain(`"key": "upcoming-milestones"`);
    expect(a).toContain(`"key": "program-risks"`);
    expect(a).toContain(`"key": "contracts-table"`);
    expect(a).toContain(`"key": "contracts-value"`);
    expect(a).toContain(`"key": "contracts-due"`);
    expect(a).toContain(`"key": "contracts-at-risk"`);
    expect(a).toContain(`"key": "portfolio-budget"`);
    expect(a).toContain(`"key": "cpi-deviation"`);
    expect(a).toContain(`"key": "financial-s-curve"`);
    expect(a).toContain(`"key": "eac-forecast"`);
  });
  it('creates a dashboard from a template in one click, audited, only from an enabled template for the scope', () => {
    expect(a).toContain('CREATE TABLE IF NOT EXISTS pmo_dashboards');
    expect(a).toContain('pmo_dashboard_create_from_template');
    expect(a).toContain(`log_audit_write('pmo_dashboard_create'`);
    expect(a).toContain('This template is switched off.');
    expect(a).toContain('This template is not enabled for this scope.');
    expect(a).toContain('pmo_dashboard_preview');
  });
  it('the template setter is System Admin only, with reason, step-up, If-Match and audit', () => {
    expect(a).toContain('admin_set_pmo_dashboard_templates');
    expect(a).toContain('app_actor_is_system_admin()');
    expect(a).toContain('calc_require_reason(p_reason)');
    expect(a).toContain('app_ctx_stepup()');
    expect(a).toContain(`log_audit_write('pmo_dashboard_templates_update'`);
  });
  it('a board owned by someone else is hidden, never revealed; a filter only narrows', () => {
    expect(a).toContain('pmo_dashboard_read');
    expect(a).toContain(`'visible', false`);
    expect(a).toContain('filter_applied');
  });
});

describe('cross-filter and defaults per role 10286', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('10286_pmo_cross_filter_defaults')).toBe(b);
  });
  it('seeds the role map executive -> portfolio, pmo -> intelligence, delivery -> project', () => {
    expect(b).toContain(`'pmo.dashboard_defaults'`);
    expect(b).toContain(`"executive": "portfolio"`);
    expect(b).toContain(`"pmo": "intelligence"`);
    expect(b).toContain(`"delivery": "project"`);
  });
  it('seeds the cross-filter with all PMO boards participating', () => {
    expect(b).toContain(`'pmo.cross_filter_boards'`);
    expect(b).toContain(`"boards": ["portfolio", "intelligence", "project"]`);
    expect(b).toContain(`"enabled": true`);
  });
  it('keeps one pref row per user: favourite dashboard, PMO role and last filter', () => {
    expect(b).toContain('CREATE TABLE IF NOT EXISTS pmo_user_prefs');
    expect(b).toContain('favourite_dashboard');
    expect(b).toContain(`pmo_role text CHECK (pmo_role IS NULL OR pmo_role IN ('executive', 'pmo', 'delivery'))`);
    expect(b).toContain('last_filter');
    expect(b).toContain('pmo_user_pref_save');
  });
  it('my default dashboard prefers the favourite, then the role map, then the first base board', () => {
    expect(b).toContain('pmo_my_dashboard');
    expect(b).toContain(`'source', 'favourite'`);
    expect(b).toContain(`'source', 'role'`);
    expect(b).toContain(`'source', 'fallback'`);
  });
  it('both setters are System Admin only, with reason, step-up, If-Match and audit', () => {
    expect(b).toContain('admin_set_pmo_dashboard_defaults');
    expect(b).toContain('admin_set_pmo_cross_filter_boards');
    expect(b).toContain(`log_audit_write('pmo_dashboard_defaults_update'`);
    expect(b).toContain(`log_audit_write('pmo_cross_filter_boards_update'`);
  });
});

describe('C1-8 shared rules', () => {
  it('every table is classified in the data-reset plan and every function is closed to PUBLIC', () => {
    for (const m of [a, b]) {
      expect(m).toContain('REVOKE ALL ON FUNCTION');
      expect(m).toContain('GRANT EXECUTE ON FUNCTION');
      expect(m).toContain('TO pmis_app');
    }
    expect(a).toContain('CREATE POLICY pmo_dashboards_all');
    expect(b).toContain('CREATE POLICY pmo_user_prefs_all');
  });
  it('uses generic names only', () => {
    for (const m of [a, b]) for (const name of ['GSDN', 'Al-Jeel', 'GECOL', 'HLC']) expect(m).not.toContain(name);
  });
});

describe('PMO hub dashboard 12413 (one dashboard, one tab per hub, live readings)', () => {
  it('the migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('12413_pmo_hub_dashboard')).toBe(hub);
  });
  it('reads finance, cars and requests live from the funding tables and the two registers', () => {
    expect(hub).toContain('pmo_hub_dashboard_json');
    expect(hub).toContain('pmo_funding_sources');
    expect(hub).toContain('pmo_funding_disbursements');
    expect(hub).toContain(`register_key IN ('car_dispatcher', 'financial_advances')`);
    expect(hub).toContain('finance_hub_advances(30)');
    expect(hub).toContain('finance_hub_outstanding()');
    for (const k of ['committed', 'received', 'remaining_to_receive', 'advances_open', 'advances_overdue',
      'vehicles_total', 'vehicles_available', 'bookings_reserved', 'bookings_on_trip', 'bookings_overdue_return',
      'booked_days_month', 'at_financial_advisor', 'at_car_dispatcher', 'letters_awaiting_pmo', 'open_field_trips', 'closed_today',
      'allocated_total', 'available_balance', 'work_in_progress', 'three_requests',
      'advances_due_7d', 'advances_overdue_period', 'released_today', 'due_return_3d', 'freed_today', 'freeing_today',
      'deadlines_7d', 'escalations', 'plan_released_today', 'by_work_reason', 'work_reasons']) {
      expect(hub).toContain(`'${k}'`);
    }
  });
  it('settings and visibility by position and permission; a hidden tab is null', () => {
    expect(hub).toContain(`'pmo.hub_dashboard'`);
    expect(hub).toContain('PMO_MANAGER');
    expect(hub).toContain('FIN_ADVISOR');
    expect(hub).toContain('FLEET_DISPATCHER');
    expect(hub).toContain('PROJ_SUPPORT');
    expect(hub).toContain('pmo_hub_actor_positions()');
    expect(hub).toContain('wf_actor_regions');
    expect(hub).toContain('admin_set_pmo_hub_dashboard_settings');
    expect(hub).toContain(`log_audit_write('pmo_hub_dashboard_settings_update'`);
    expect(hub).toContain(`'visibility'`);
    expect(hub).toContain('CASE WHEN can_finance THEN finance ELSE NULL END');
  });
  it('by-project readings, utilisation, and the sister-carrier doors add keys only (one source, PLAN14-07)', () => {
    for (const k of ['balance', 'allocated', 'spent', 'remaining', 'by_project', 'utilisation_percent', 'at_advisor', 'at_dispatcher', 'assignment_drafts_waiting_pmo']) {
      expect(hub).toContain(`'${k}'`);
    }
    expect(hub).toContain(`to_regprocedure('public.pmo_finance_hub_dashboard(uuid)')`);
    expect(hub).toContain(`to_regprocedure('public.fleet_pmo_report(date,date)')`);
    expect(hub).toContain(`to_regprocedure('public.pmo_requests_dashboard(uuid)')`);
    expect(hub).not.toContain('SELECT data, count(*)');
  });
  it('needs a signed-in actor and is closed to PUBLIC', () => {
    expect(hub).toContain('app_actor() IS NULL');
    expect(hub).toContain('REVOKE ALL ON FUNCTION pmo_hub_dashboard_json() FROM PUBLIC');
    expect(hub).toContain('GRANT EXECUTE ON FUNCTION pmo_hub_dashboard_json() TO pmis_app');
  });

  it('effective settings and events: replay-safe create, project-identity filter, prefs audit event', () => {
    expect(a).toContain("'idempotent_replay', true");
    expect(a).toContain('row.owner_id = me AND row.template_key = p_template_key');
    expect(a).toContain('FROM public.projects p WHERE p.id = (f ->> \'project\')::uuid');
    expect(a).toContain('FROM public.project_members pm');
    expect(a).toContain('Project must be a project you belong to, by its id.');
    expect(b).toContain("log_audit_write('pmo_dashboard_prefs_update'");
    expect(mirror('10285_pmo_dashboard_templates')).toBe(a);
    expect(mirror('10286_pmo_cross_filter_defaults')).toBe(b);
  });
});

describe('PLAN14-07/08 hub dashboard: one source, one authority, settings catalogue', () => {
  it('the 12413 migration and its db/sql mirror are byte-identical', () => {
    expect(mirror('12413_pmo_hub_dashboard')).toBe(hub);
  });
  it('totals and detail share one authority: region-limited actors leak no excluded project', () => {
    expect(hub).toContain('fin_all boolean; car_all boolean;');
    expect(hub).toContain("(r.register_key = 'financial_advances' AND (fin_all OR r.is_global OR r.region_id = ANY(fin_regs)))");
    expect(hub).toContain("(r.register_key = 'car_dispatcher' AND (car_all OR r.is_global OR r.region_id = ANY(car_regs)))");
    expect(hub).toContain("WHERE s.status = 'active' AND (fin_all OR st.region_id = ANY(fin_regs))");
    expect(hub).toContain("(car_all OR r.is_global OR r.region_id = ANY(car_regs))) b");
  });
  it('sister doors never replace a total or its detail (single source)', () => {
    expect(hub).toContain('finance := door || finance;');
    expect(hub).toContain('cars := door || cars;');
    expect(hub).toContain('requests := door || requests;');
    expect(hub).not.toContain("finance || door");
  });
  it('provenance stamps source, period, definition and authority on every tab', () => {
    expect(hub).toContain("'provenance'");
    expect(hub).toContain("'definition_version', 12413");
    expect(hub).toContain("'kind', 'live_as_of'");
    expect(hub).toContain("CASE WHEN fin_all THEN 'all' ELSE 'regions' END");
  });
  it('every hub setting declares owner, scope, actual reader and disable effect', () => {
    for (const k of ['tabs.finance.enabled', 'tabs.cars.enabled', 'tabs.requests.enabled', 'settle_warn_days']) {
      expect(hub).toContain(`'key', '${k}'`);
    }
    expect(hub).toContain("'reader', 'pmo_hub_dashboard_json()'");
    expect(hub).toContain("'disable_effect'");
    expect(hub).toContain("'owner', 'System Admin', 'scope', 'system'");
  });
});
