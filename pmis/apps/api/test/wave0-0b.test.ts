import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Api, beginAs, loggedIn, makeAdmin, makeUser, startApp, superDb } from './helpers';

/**
 * Wave 0 batch 0B acceptance (Gemini ruling): definer doors only, no broad
 * direct grants, no generic actor policies. Every assertion below runs on a
 * real sham_app connection (TEST_DATABASE_URL) or through the HTTP API as
 * that role; the superuser connection is fixtures only.
 */
describe('wave0 0B definer doors (sham_app evidence)', () => {
  let sup: PgClient;
  let app: Awaited<ReturnType<typeof startApp>>;
  let admin: Awaited<ReturnType<typeof makeAdmin>>;
  let plain: Awaited<ReturnType<typeof makeUser>>;
  let adminApi: Api;
  let plainApi: Api;

  const asApp = async <T>(fn: (c: PgClient) => Promise<T>): Promise<T> => {
    const c = new PgClient({ connectionString: process.env.TEST_DATABASE_URL });
    await c.connect();
    try {
      await c.query('BEGIN');
      const out = await fn(c);
      await c.query('ROLLBACK');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      await c.end();
    }
  };

  beforeAll(async () => {
    sup = await superDb();
    admin = await makeAdmin(sup);
    plain = await makeUser(sup, { status: 'active' });
    app = await startApp();
    adminApi = await loggedIn(app, admin);
    plainApi = await loggedIn(app, plain);
  });
  afterAll(async () => {
    await app?.close();
    await sup?.end();
  });

  it('CORE-02: engine_step has 2 active rows, tick returns counters, unknown engine raises', async () => {
    await asApp(async (c) => {
      await beginAs(c, admin.id);
      const n = await c.query('SELECT count(*)::int AS n FROM engine_step WHERE is_active');
      expect(n.rows[0].n).toBe(2);
      const tick = await c.query(`SELECT engine_steps_run('notif_policy', '{}'::jsonb) AS j`);
      expect(tick.rows[0].j).toBeTypeOf('object');
      expect(Object.keys(tick.rows[0].j).length).toBeGreaterThan(0);
      await expect(c.query(`SELECT engine_steps_run('no_such_engine', '{}'::jsonb)`)).rejects.toThrow(/no active step/);
    });
  });

  it('CORE-04: activation packs door returns 8 as System Admin, refuses a plain user, direct table closed', async () => {
    const res = await adminApi.call('get', '/settings/activation-packs');
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(8);
    const denied = await plainApi.call('get', '/settings/activation-packs');
    expect(denied.status).toBe(403);
    await asApp(async (c) => {
      await beginAs(c, admin.id);
      await c.query('SAVEPOINT wave0_probe');
      await expect(c.query('SELECT * FROM activation_packs')).rejects.toThrow(/permission denied/);
      await c.query('ROLLBACK TO SAVEPOINT wave0_probe');
      const door = await c.query('SELECT activation_packs_json() AS j');
      expect(door.rows[0].j.items).toHaveLength(8);
    });
    await asApp(async (c) => {
      await beginAs(c, plain.id);
      await expect(c.query('SELECT activation_packs_json()')).rejects.toThrow(/not permitted/);
    });
  });

  it('CORE-04/05: no direct SELECT/INSERT/UPDATE on the closed tables, no generic wave0 policy', async () => {
    await asApp(async (c) => {
      const tables = [
        'pmo_wbs_nodes', 'vendor_sla_rules', 'vendor_scorecards', 'pmo_risk_responses',
        'pmo_demands', 'pmo_stage_gate_decisions', 'pmo_allocations', 'pmo_budget_cost_class',
        'pmo_funding_sources', 'pmo_risk_exposure_snapshots', 'settings_scoped', 'support_cases',
        'slack_workspaces', 'activation_packs', 'activation_pack_runs', 'automation_flows',
        'wbs_template_nodes', 'pmo_gate_presets', 'automation_flow_skips', 'link_triggers',
        'intake_staged', 'pmo_demand_project_queue', 'pmo_milestone_ledger_links',
        'automation_event_outbox', 'pmo_content_library', 'intfw_connections',
      ];
      for (const t of tables) {
        for (const priv of ['SELECT', 'INSERT', 'UPDATE']) {
          const r = await c.query('SELECT has_table_privilege($1, $2, $3) AS ok', ['sham_app', `public.${t}`, priv]);
          expect(r.rows[0].ok, `${priv} on ${t}`).toBe(false);
        }
      }
      const pol = await c.query(
        `SELECT count(*)::int AS n FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE 'wave0_actor%'`);
      expect(pol.rows[0].n).toBe(0);
    });
  });

  it('CORE-05: originals without internal check are not executable; checked doors are', async () => {
    await asApp(async (c) => {
      const closed = [
        'public.notif_escalation_tick(timestamptz)', 'public.automation_flow_conditions_match(uuid,uuid)',
        'public.link_column_gaps()', 'public.check_constraint_gaps()', 'public.delete_retention_matrix()',
        'public.attachment_owner_report()', 'public.record_lineage(text,text)',
        'public.delete_impact_dry_run(text)', 'public.payment_milestone_validate(uuid)',
        'public.pmo_benefit_reviews_due(date)', 'public.pmo_in_scope_site(uuid,integer)',
        'public.fin_balance(uuid)', 'public.wbs_templates_json()', 'public.pmo_content_library_json(text)',
      ];
      for (const f of closed) {
        const r = await c.query('SELECT has_function_privilege($1, $2, $3) AS ok', ['sham_app', f, 'EXECUTE']);
        expect(r.rows[0].ok, f).toBe(false);
      }
      const open = [
        'public.mail_send_guard(text)', 'public.meeting_carry_actions(uuid)',
        'public.log_audit_write(text,text,text,jsonb,jsonb,text,uuid,integer,uuid,boolean)',
        'public.log_audit_write_job(text,text,text,jsonb,jsonb,text)',
        'public.activation_setting_json(text)', 'public.pmo_payment_milestones_json()',
      ];
      for (const f of open) {
        const r = await c.query('SELECT has_function_privilege($1, $2, $3) AS ok', ['sham_app', f, 'EXECUTE']);
        expect(r.rows[0].ok, f).toBe(true);
      }
    });
  });

  it('CORE-05: job branches accept only their exact signed job', async () => {
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'alert_rules' });
      const dash = await c.query('SELECT dashboard_target_policy_state() AS j');
      expect(dash.rows[0].j).toHaveProperty('manual_override');
    });
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'plc_governance' });
      const plc = await c.query('SELECT pmo_plc_governance_settings_state() AS j');
      expect(plc.rows[0].j).toHaveProperty('settings');
      await expect(c.query('SELECT dashboard_target_policy_state()')).rejects.toThrow(/no signed-in actor/);
    });
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'notifications_retention' });
      const tick = await c.query('SELECT notifications_retention_tick() AS j');
      expect(tick.rows[0].j).toHaveProperty('archived');
      const audit = await c.query(
        `SELECT log_audit_write_job('wave0_probe', 'job', 'retention', NULL, '{}'::jsonb, 'wave0 test') AS id`);
      expect(Number(audit.rows[0].id)).toBeGreaterThan(0);
    });
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'some_other_job' });
      await c.query('SAVEPOINT wave0_probe');
      await expect(c.query(
        `SELECT log_audit_write_job('wave0_probe', 'job', 'x', NULL, '{}'::jsonb, 'wave0 test')`))
        .rejects.toThrow(/four signed jobs/);
      await c.query('ROLLBACK TO SAVEPOINT wave0_probe');
      await expect(c.query('SELECT notifications_retention_tick()')).rejects.toThrow(/signed job or System Admin/);
    });
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'notification_policy' });
      const esc = await c.query('SELECT notif_escalation_tick_checked() AS n');
      expect(typeof esc.rows[0].n).toBe('number');
    });
  });

  it('B1: methodology scan door accepts only the signed notification_policy job or settings/edit', async () => {
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'notification_policy' });
      const r = await c.query('SELECT methodology_linkage_scan() AS r');
      expect(r.rows[0].r).toBeTypeOf('object');
      expect(r.rows[0].r).toHaveProperty('wip');
    });
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'some_other_job' });
      await expect(c.query('SELECT methodology_linkage_scan()'))
        .rejects.toThrow(/methodology_linkage_scan: signed notification_policy job/);
    });
    await asApp(async (c) => {
      await beginAs(c, plain.id);
      await expect(c.query('SELECT methodology_linkage_scan()'))
        .rejects.toThrow(/methodology_linkage_scan: signed notification_policy job/);
    });
    await asApp(async (c) => {
      // no signed context at all: the old guard let this through
      await expect(c.query('SELECT methodology_linkage_scan()'))
        .rejects.toThrow(/methodology_linkage_scan: signed notification_policy job/);
    });
  });

  it('B1 deep: effective-config door accepts the signed job over hybrid/agile data, refuses others', async () => {
    // Seed the exact data that made the scan reach
    // methodology_effective_config inside the notification_policy job:
    // a hybrid release past Fix/Flex tolerance with no governance
    // decision reference, and an in-progress agile item past its
    // service-class SLA. Fixtures only, on the superuser connection.
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const projectId = (await sup.query(
      `INSERT INTO projects (code, name_en, delivery_methodology)
       VALUES ($1, 'B1 deep hybrid', 'hybrid') RETURNING id`,
      [`B1DEEP${suffix}`])).rows[0].id as string;
    await sup.query(
      `INSERT INTO project_methodology_roles (project_id, user_id, role, is_primary)
       VALUES ($1, $2, 'delivery_lead', true)`, [projectId, admin.id]);
    await sup.query(
      `INSERT INTO agile_releases (project_id, name, status, scope_change_percent)
       VALUES ($1, 'B1 deep release', 'planned', 25)`, [projectId]);
    await sup.query(
      `INSERT INTO agile_work_items
         (project_id, title, status, board_column, service_class, assignee_id, started_at)
       VALUES ($1, 'B1 deep item', 'in_progress', 'in_progress', 'standard', $2,
               now() - interval '30 days')`, [projectId, admin.id]);

    // The signed job alone (no actor) reads the effective config and the
    // whole scan completes over the seeded hybrid/agile rows.
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'notification_policy' });
      const eff = await c.query(
        'SELECT methodology_effective_config($1) AS r', [projectId]);
      expect(eff.rows[0].r.delivery_methodology).toBe('hybrid');
      expect(eff.rows[0].r.handover.open_releases).toBeGreaterThanOrEqual(1);
      // One level down, neither internal read refuses the signed job:
      // governance carries no actor guard, settings_read is definer-only.
      const gov = await c.query(
        'SELECT governance_effective_config($1) AS r', [projectId]);
      expect(gov.rows[0].r.project_id).toBe(projectId);
      const scan = await c.query('SELECT methodology_linkage_scan() AS r');
      expect(scan.rows[0].r.hybrid).toBeGreaterThanOrEqual(1);
      expect(scan.rows[0].r.sla).toBeGreaterThanOrEqual(1);
    });
    // The manual settings/edit path (admin) still reads it.
    await asApp(async (c) => {
      await beginAs(c, admin.id);
      const eff = await c.query(
        'SELECT methodology_effective_config($1) AS r', [projectId]);
      expect(eff.rows[0].r.delivery_methodology).toBe('hybrid');
    });
    // Another signed job, a plain actor and no context are all refused
    // by the self-identifying door.
    await asApp(async (c) => {
      await beginAs(c, null, { via: 'job', jobName: 'some_other_job' });
      await expect(c.query('SELECT methodology_effective_config($1)', [projectId]))
        .rejects.toThrow(/methodology_effective_config: signed notification_policy job/);
    });
    await asApp(async (c) => {
      await beginAs(c, plain.id);
      await expect(c.query('SELECT methodology_effective_config($1)', [projectId]))
        .rejects.toThrow(/methodology_effective_config: signed notification_policy job/);
    });
    await asApp(async (c) => {
      await expect(c.query('SELECT methodology_effective_config($1)', [projectId]))
        .rejects.toThrow(/methodology_effective_config: signed notification_policy job/);
    });
    // The guardless core and the internal settings read are not
    // executable by the application role at all.
    await asApp(async (c) => {
      for (const f of [
        'public.methodology_effective_config_core_b1(uuid)',
        'public.methodology_settings_read()',
      ]) {
        const r = await c.query(
          'SELECT has_function_privilege($1, $2, $3) AS ok',
          ['sham_app', f, 'EXECUTE']);
        expect(r.rows[0].ok, f).toBe(false);
      }
    });
  });

  it('DOM-34: perf settings and settings coverage answer without 5xx; plain user refused', async () => {
    for (const path of ['/perf/settings', '/settings/coverage', '/vendor-sla/rules',
      '/pmo-wbs/templates', '/pmo-register-templates/content', '/pmo/stage-gates/presets',
      '/pmo/demands/project-queue', '/me/day/pmo']) {
      const res = await adminApi.call('get', path);
      expect(res.status, path).toBe(200);
    }
    const denied = await plainApi.call('get', '/settings/coverage');
    expect(denied.status).toBe(403);
    const milestones = await adminApi.call('get', '/pmo-finance/payment-milestones');
    expect(milestones.status).toBe(200);
    expect(Array.isArray(milestones.body.items)).toBe(true);
  });

  it('activation_setting_json serves only license.vendor_key', async () => {
    await asApp(async (c) => {
      await beginAs(c, admin.id);
      const ok = await c.query(`SELECT activation_setting_json('license.vendor_key') AS j`);
      expect(ok.rows[0].j).toHaveProperty('value');
      await expect(c.query(`SELECT activation_setting_json('some.other.key')`))
        .rejects.toThrow(/only license.vendor_key/);
    });
  });
});
