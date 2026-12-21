import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, beginAs, loggedIn, startApp, superDb } from './helpers';
import { actor, makeSite } from './wf-helpers';
import { G } from './reg-helpers';

/**
 * PMO-03 (migration 9795): stage gates with Go/Kill/Hold/Recycle decisions, decision rights that
 * read the live PMO type setting, entry and exit evidence per gate, and the maturity ladder.
 * The gates build on the quorum engine (9120) and the goals engine (4245); nothing is rebuilt.
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  // pmo.type / pmo.governance_limits are shared settings keys in the one test database:
  // serialize with the other suites that write them (pmo-type, pmo-demand).
  await db.query('SELECT pg_advisory_lock(386501)');
}, 600000);
afterAll(async () => {
  await db.query('SELECT pg_advisory_unlock(386501)');
  await db.end();
  await app.close();
});

const EVIDENCE = (gate: string, keys: readonly string[]) => {
  const entry: Record<string, string> = {};
  for (const k of keys) entry[k] = `${gate}-${k}`;
  return entry;
};

describe('pmo stage gates (migration 9795)', () => {
  it('seeds five gates and a 1-5 ladder, gates decisions in order, enforces rights and quorum, and assesses maturity', async () => {
    const { admin, api } = await adminApi(app, db);
    const settings = await api.call('get', '/pmo/stage-gates/settings');
    expect(settings.status).toBe(200);
    expect(settings.body.type).toBe('controlling'); // #3865 seed (migration 9629); consumer reads it live
    expect(settings.body.maturity_target_level).toBeGreaterThanOrEqual(1);
    expect(settings.body.maturity_target_level).toBeLessThanOrEqual(5);
    expect(settings.body.definitions.map((d: { gate_key: string }) => d.gate_key)).toEqual(
      ['idea', 'business_case', 'plan', 'execution', 'closure']);
    expect(settings.body.levels.map((l: { level: number }) => l.level)).toEqual([1, 2, 3, 4, 5]);
    expect(settings.body.can_edit).toBe(true);
    expect(settings.headers.etag).toBeTruthy();
    const originalTarget = settings.body.maturity_target_level as number;
    const version = settings.body.version as number;

    // the maturity target is a guarded settings write: reason, step-up and If-Match required
    expect((await api.call('put', '/pmo/stage-gates/settings/maturity',
      { target_level: 4, reason: 'pmo gates test' })).status).toBe(428);
    expect((await api.call('put', '/pmo/stage-gates/settings/maturity',
      { target_level: 4, reason: 'pmo gates test' }, { 'If-Match': '"999"' })).status).toBe(412);
    expect((await api.call('put', '/pmo/stage-gates/settings/maturity',
      { target_level: 6, reason: 'pmo gates test' }, { 'If-Match': `"${version}"` })).status).toBe(422);
    const put = await api.call('put', '/pmo/stage-gates/settings/maturity',
      { target_level: 4, reason: 'pmo gates test' }, { 'If-Match': `"${version}"` });
    expect(put.status).toBe(200);
    expect(put.body.maturity_target_level).toBe(4);

    try {
      const site = await makeSite(db);
      const stateUrl = `/pmo/stage-gates/state?subject_kind=site&subject_id=${site.id}`;
      const st0 = await api.call('get', stateUrl);
      expect(st0.status).toBe(200);
      expect(st0.body.status).toBe('in_flight');
      expect(st0.body.current_gate_key).toBe('idea');
      expect(st0.body.type).toBe('controlling'); // live #3865 seed, read through the state door
      expect(st0.body.gates).toHaveLength(5);
      expect(st0.body.decisions).toEqual([]);
      expect(st0.body.maturity.target_level).toBe(4);

      // a go on business_case before idea has passed is refused
      const early = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'business_case', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'too early', evidence: EVIDENCE('business_case',
          ['business_case_draft', 'benefits_outline', 'cost_estimate', 'business_case_approved', 'benefits_baselined']),
      });
      expect(early.status).toBe(422);

      // a go on idea without its entry evidence is refused
      const noEvidence = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'no evidence', evidence: {},
      });
      expect(noEvidence.status).toBe(422);

      // a go on idea with entry evidence but no exit evidence is refused
      const noExit = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'no exit', evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      });
      expect(noExit.status).toBe(422);

      const ideaGo = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'idea screened and sponsored',
        evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named', 'idea_screened', 'sponsor_confirmed']),
      });
      expect(ideaGo.status).toBe(200);
      expect(ideaGo.body.decision.round).toBe(1);
      expect(ideaGo.body.decision.decision).toBe('go');
      expect(ideaGo.body.state.current_gate_key).toBe('business_case');

      // a passed gate is not decided again
      const again = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'hold',
        note: 'too late', evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      });
      expect(again.status).toBe(422);

      // a hold needs entry evidence only; the state is held until the gate passes
      const hold = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'business_case', subject_kind: 'site', subject_id: site.id, decision: 'hold',
        note: 'waiting on costs',
        evidence: EVIDENCE('business_case', ['business_case_draft', 'benefits_outline', 'cost_estimate']),
      });
      expect(hold.status).toBe(200);
      expect((await api.call('get', stateUrl)).body.status).toBe('held');

      const bcGo = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'business_case', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'business case approved',
        evidence: EVIDENCE('business_case',
          ['business_case_draft', 'benefits_outline', 'cost_estimate', 'business_case_approved', 'benefits_baselined']),
      });
      expect(bcGo.status).toBe(200);
      expect((await api.call('get', stateUrl)).body.current_gate_key).toBe('plan');

      // a decision may link an existing goal (OKRs, 4245); the state carries its health
      // beginAs signs the context for the current transaction, so the goal is saved inside BEGIN/COMMIT (the same pattern as contract-lifecycle.test.ts)
      await db.query('BEGIN');
      await beginAs(db, admin.id);
      const goal = (await db.query(
        `SELECT public.goal_save(NULL, 'Faster procurement', 'مشتريات أسرع', $1::uuid, '2026-Q1', NULL, 'active', 'okr') AS r`,
        [admin.id])).rows[0].r as { id: string };
      await db.query('COMMIT');
      const planGo = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'plan', subject_kind: 'site', subject_id: site.id, decision: 'go', goal_id: goal.id,
        note: 'plan approved with goal linked',
        evidence: EVIDENCE('plan', ['plan_draft', 'schedule_baseline', 'budget_baseline', 'plan_approved', 'resources_committed']),
      });
      expect(planGo.status).toBe(200);
      const st1 = await api.call('get', stateUrl);
      expect(st1.body.goals).toHaveLength(1);
      expect(st1.body.goals[0].id).toBe(goal.id);

      // a kill ends the subject: nothing more may be decided
      const kill = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'execution', subject_kind: 'site', subject_id: site.id, decision: 'kill',
        note: 'execution stopped by the board',
        evidence: EVIDENCE('execution', ['execution_started', 'progress_reports']),
      });
      expect(kill.status).toBe(200);
      expect((await api.call('get', stateUrl)).body.status).toBe('killed');
      const afterKill = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'closure', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'too late', evidence: EVIDENCE('closure', ['closure_report', 'lessons_captured', 'benefits_realised_or_handed_over', 'project_closed']),
      });
      expect(afterKill.status).toBe(422);

      // the decision log is append-only and oldest first
      const list = await api.call('get', `/pmo/stage-gates/decisions?subject_kind=site&subject_id=${site.id}`);
      expect(list.status).toBe(200);
      expect(list.body.map((d: { decision: string }) => d.decision)).toEqual(['go', 'hold', 'go', 'go', 'kill']);

      // decision rights: a System Admin may decide; a plain viewer may not
      const rights = await api.call('get',
        `/pmo/stage-gates/decision-rights?gate_key=idea&subject_kind=site&subject_id=${site.id}`);
      expect(rights.status).toBe(200);
      expect(rights.body.mode).toBe('role');
      expect(rights.body.can_decide).toBe(true);
      const viewer = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: null, modules: null });
      const viewerApi = await loggedIn(app, viewer.user);
      const fresh = await makeSite(db);
      const denied = await viewerApi.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: fresh.id, decision: 'go',
        note: 'viewer tries',
        evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named', 'idea_screened', 'sponsor_confirmed']),
      });
      expect(denied.status).toBe(403);

      // a definition is saved by an admin; a bad key and duplicate evidence keys are refused
      const badKey = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'Bad Key', sequence: 6, name_en: 'Pilot', name_ar: 'تجريبي',
        entry_evidence: [], exit_evidence: [],
      });
      expect(badKey.status).toBe(422);
      const dupKeys = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'pilot', sequence: 6, name_en: 'Pilot', name_ar: 'تجريبي',
        entry_evidence: [
          { key: 'pilot_plan', label_en: 'Pilot plan', label_ar: 'خطة تجريبية' },
          { key: 'pilot_plan', label_en: 'Pilot plan again', label_ar: 'خطة تجريبية مرة أخرى' },
        ],
        exit_evidence: [],
      });
      expect(dupKeys.status).toBe(422);
      const pilot = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'pilot', sequence: 6, name_en: 'Pilot', name_ar: 'تجريبي',
        entry_evidence: [{ key: 'pilot_plan', label_en: 'Pilot plan', label_ar: 'خطة تجريبية' }],
        exit_evidence: [{ key: 'pilot_done', label_en: 'Pilot done', label_ar: 'اكتمال التجربة' }],
      });
      expect(pilot.status).toBe(200);
      expect(pilot.body.gate_key).toBe('pilot');
      const afterDef = await api.call('get', '/pmo/stage-gates/settings');
      expect(afterDef.body.definitions.map((d: { gate_key: string }) => d.gate_key)).toContain('pilot');
      const pilotOff = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'pilot', sequence: 6, name_en: 'Pilot', name_ar: 'تجريبي',
        entry_evidence: [{ key: 'pilot_plan', label_en: 'Pilot plan', label_ar: 'خطة تجريبية' }],
        exit_evidence: [{ key: 'pilot_done', label_en: 'Pilot done', label_ar: 'اكتمال التجربة' }],
        is_active: false,
      });
      expect(pilotOff.status).toBe(200);
      expect(pilotOff.body.is_active).toBe(false);

      // maturity: an assessment records the current level; a bad level is refused; a viewer may not assess
      const assess = await api.call('post', '/pmo/stage-gates/maturity/assessments', {
        subject_kind: 'site', subject_id: site.id, level: 2, note: 'first assessment',
      });
      expect(assess.status).toBe(200);
      expect(assess.body.current_level).toBe(2);
      expect(assess.body.target_level).toBe(4);
      expect(assess.body.assessments).toHaveLength(1);
      const badLevel = await api.call('post', '/pmo/stage-gates/maturity/assessments', {
        subject_kind: 'site', subject_id: site.id, level: 6, note: 'too high',
      });
      expect(badLevel.status).toBe(422);
      const viewerAssess = await viewerApi.call('post', '/pmo/stage-gates/maturity/assessments', {
        subject_kind: 'site', subject_id: site.id, level: 3, note: 'viewer tries',
      });
      expect(viewerAssess.status).toBe(403);
      const mat = await api.call('get', `/pmo/stage-gates/maturity?subject_kind=site&subject_id=${site.id}`);
      expect(mat.status).toBe(200);
      expect(mat.body.current_level).toBe(2);
      expect(mat.body.levels).toHaveLength(5);

      // quorum-backed gate: a go needs the attached policy approved; a kill needs it rejected
      const ops = await api.call('get', '/settings/advanced-ops');
      if (!ops.body.config?.approval_quorum?.enabled) {
        const on = {
          approval_quorum: { enabled: true, require_reason: true },
          vendor_sla: { enabled: false, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
          document_review: { enabled: false, min_reviewers: 2, external_notify: false },
          incident_investigation: { enabled: false, require_capa_verification: true, external_notify: false },
        };
        const turned = await api.call('put', '/settings/advanced-ops',
          { reason: 'pmo gates test on', config: on }, { 'If-Match': `"${ops.body.version}"` });
        expect(turned.status).toBe(200);
      }
      const pol = await api.call('post', '/approval-quorum/policies', {
        area: 'pmo_stage_gate', name_en: 'Gate quorum', name_ar: 'نصاب البوابة',
        quorum_n: 1, quorum_m: 1, eligible_user_ids: [admin.id],
      });
      expect(pol.status).toBe(200);
      const attach = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'plan', sequence: 3, name_en: 'Plan', name_ar: 'الخطة',
        entry_evidence: [
          { key: 'plan_draft', label_en: 'Plan draft', label_ar: 'مسودة الخطة' },
          { key: 'schedule_baseline', label_en: 'Schedule baseline', label_ar: 'خط أساس الجدول' },
          { key: 'budget_baseline', label_en: 'Budget baseline', label_ar: 'خط أساس الميزانية' },
        ],
        exit_evidence: [
          { key: 'plan_approved', label_en: 'Plan approved', label_ar: 'اعتماد الخطة' },
          { key: 'resources_committed', label_en: 'Resources committed', label_ar: 'تخصيص الموارد' },
        ],
        quorum_policy_id: pol.body.id,
      });
      expect(attach.status).toBe(200);
      const qSite = await makeSite(db);
      const qRights = await api.call('get',
        `/pmo/stage-gates/decision-rights?gate_key=plan&subject_kind=site&subject_id=${qSite.id}`);
      expect(qRights.body.mode).toBe('quorum');
      expect(qRights.body.eligible_user_ids).toContain(admin.id);
      for (const [gate, keys] of [
        ['idea', ['problem_statement', 'sponsor_named', 'idea_screened', 'sponsor_confirmed']],
        ['business_case', ['business_case_draft', 'benefits_outline', 'cost_estimate', 'business_case_approved', 'benefits_baselined']],
      ] as const) {
        const r = await api.call('post', '/pmo/stage-gates/decisions', {
          gate_key: gate, subject_kind: 'site', subject_id: qSite.id, decision: 'go',
          note: `pass ${gate}`, evidence: EVIDENCE(gate, keys),
        });
        expect(r.status).toBe(200);
      }
      const noQuorum = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'plan', subject_kind: 'site', subject_id: qSite.id, decision: 'go',
        note: 'no quorum yet',
        evidence: EVIDENCE('plan', ['plan_draft', 'schedule_baseline', 'budget_baseline', 'plan_approved', 'resources_committed']),
      });
      expect(noQuorum.status).toBe(422);
      // votes are cast against the gate-scoped quorum subject, so approval cannot carry to another gate
      expect(qRights.body.quorum_subject_id).toBeTruthy();
      expect(qRights.body.quorum_subject_id).not.toBe(qSite.id);
      const vote = await api.call('post', '/approval-quorum/votes', {
        policy_id: pol.body.id, subject_type: 'pmo_stage_gate', subject_id: qRights.body.quorum_subject_id, round: 1,
        decision: 'approve', note: 'plan approved by quorum',
      });
      expect(vote.status).toBe(200);
      expect(vote.body.evaluation.state).toBe('approved');
      const qGo = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'plan', subject_kind: 'site', subject_id: qSite.id, decision: 'go',
        note: 'quorum approved',
        evidence: EVIDENCE('plan', ['plan_draft', 'schedule_baseline', 'budget_baseline', 'plan_approved', 'resources_committed']),
      });
      expect(qGo.status).toBe(200);
      expect(qGo.body.decision.quorum_evaluation.state).toBe('approved');
      const detach = await api.call('post', '/pmo/stage-gates/definitions', {
        gate_key: 'plan', sequence: 3, name_en: 'Plan', name_ar: 'الخطة',
        entry_evidence: [
          { key: 'plan_draft', label_en: 'Plan draft', label_ar: 'مسودة الخطة' },
          { key: 'schedule_baseline', label_en: 'Schedule baseline', label_ar: 'خط أساس الجدول' },
          { key: 'budget_baseline', label_en: 'Budget baseline', label_ar: 'خط أساس الميزانية' },
        ],
        exit_evidence: [
          { key: 'plan_approved', label_en: 'Plan approved', label_ar: 'اعتماد الخطة' },
          { key: 'resources_committed', label_en: 'Resources committed', label_ar: 'تخصيص الموارد' },
        ],
        quorum_policy_id: null,
      });
      expect(detach.status).toBe(200);
      expect(detach.body.quorum_policy_id).toBeNull();

      // live type behaviour: Controlling locks a passed gate and mandates exit evidence;
      // Directive manages directly and may hold a passed gate to reopen it; Supportive treats
      // exit evidence as guidance. Switching loses nothing: the decision log only grows.
      const setType = async (type: string) => {
        await db.query(`INSERT INTO public.settings (key, value, updated_at) VALUES ('pmo.type', $1::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
          [JSON.stringify(type)]);
      };
      const tSite = await makeSite(db);
      const tState = `/pmo/stage-gates/state?subject_kind=site&subject_id=${tSite.id}`;
      await setType('controlling'); // test fixture only; production seed is #3865's
      const ideaEvidence = EVIDENCE('idea', ['problem_statement', 'sponsor_named', 'idea_screened', 'sponsor_confirmed']);
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: tSite.id, decision: 'go',
        note: 'idea passes under controlling', evidence: ideaEvidence,
      })).status).toBe(200);
      const controllingRights = await api.call('get',
        `/pmo/stage-gates/decision-rights?gate_key=idea&subject_kind=site&subject_id=${tSite.id}`);
      expect(controllingRights.body.type).toBe('controlling');
      // can_approve rides decision-rights: live through the #3865 door when it
      // is merged, explicitly unavailable (never invented) before that.
      expect(['live', 'unavailable_until_3865']).toContain(controllingRights.body.can_approve.basis);
      if (controllingRights.body.can_approve.basis === 'live') {
        expect(controllingRights.body.can_approve).toMatchObject(
          { type: 'controlling', can_approve: true, required_role: 'pmo', actor_role: 'system_admin' });
      }
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: tSite.id, decision: 'hold',
        note: 'locked under controlling', evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      })).status).toBe(422);
      await setType('directive');
      const directiveRights = await api.call('get',
        `/pmo/stage-gates/decision-rights?gate_key=idea&subject_kind=site&subject_id=${tSite.id}`);
      expect(directiveRights.body.type).toBe('directive');
      expect(directiveRights.body.rule_en).not.toBe(controllingRights.body.rule_en);
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: tSite.id, decision: 'hold',
        note: 'reopened under directive', evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      })).status).toBe(200);
      expect((await api.call('get', tState)).body.current_gate_key).toBe('idea');
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: tSite.id, decision: 'go',
        note: 'idea passes again', evidence: ideaEvidence,
      })).status).toBe(200);
      await setType('supportive');
      await db.query('BEGIN');
      await beginAs(db, admin.id);
      const viewerGoal = (await db.query(
        `SELECT public.goal_save(NULL, 'Gate notice goal', 'هدف إشعار البوابة', $1::uuid, '2026-Q1', NULL, 'active', 'okr') AS r`,
        [viewer.user.id])).rows[0].r as { id: string };
      await db.query('COMMIT');
      // exit evidence is guidance under Supportive, and the goal owner is notified of the decision
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'business_case', subject_kind: 'site', subject_id: tSite.id, decision: 'go',
        goal_id: viewerGoal.id, note: 'business case under supportive',
        evidence: EVIDENCE('business_case', ['business_case_draft', 'benefits_outline', 'cost_estimate']),
      })).status).toBe(200);
      const notices = await db.query(
        `SELECT count(*)::int AS n FROM public.notifications WHERE user_id = $1 AND kind = 'pmo_stage_gate_decided'`,
        [viewer.user.id]);
      expect(notices.rows[0].n).toBeGreaterThanOrEqual(1);
      // Strategic routes to the portfolio board: rights name the board, and a
      // plain viewer (not board, not quorum, not admin) cannot decide.
      await setType('strategic');
      const strategicRights = await api.call('get',
        `/pmo/stage-gates/decision-rights?gate_key=plan&subject_kind=site&subject_id=${tSite.id}&amount=100&currency=LYD`);
      expect(strategicRights.body.type).toBe('strategic');
      expect(strategicRights.body.rule_en).toContain('portfolio board');
      if (strategicRights.body.can_approve.basis === 'live') {
        expect(strategicRights.body.can_approve).toMatchObject(
          { type: 'strategic', required_role: 'portfolio_board', compliance_mandatory: true });
      }
      expect((await viewerApi.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'plan', subject_kind: 'site', subject_id: tSite.id, decision: 'go',
        note: 'viewer under strategic',
        evidence: EVIDENCE('plan', ['plan_draft', 'schedule_baseline', 'budget_baseline', 'plan_approved', 'resources_committed']),
      })).status).toBe(403);
      // A claimed delegation_role above the caller's real role is refused:
      // the supportive goal owner (project_manager) cannot claim the board band.
      await setType('supportive');
      const spoofSite = await makeSite(db);
      const spoof = await viewerApi.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: spoofSite.id, decision: 'go',
        goal_id: viewerGoal.id, note: 'claiming a higher band',
        amount: 10, currency: 'LYD', delegation_role: 'portfolio_board',
        evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      });
      expect(spoof.status).toBe(422);
      const honest = await viewerApi.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: spoofSite.id, decision: 'go',
        goal_id: viewerGoal.id, note: 'own band, supportive guidance',
        amount: 10, currency: 'LYD', delegation_role: 'project_manager',
        evidence: EVIDENCE('idea', ['problem_statement', 'sponsor_named']),
      });
      expect(honest.status, JSON.stringify(honest.body)).toBe(200);
      expect(honest.body.can_approve.actor_role).toBe('project_manager');
      await setType('controlling');
      expect((await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'plan', subject_kind: 'site', subject_id: tSite.id, decision: 'go',
        note: 'exit evidence mandatory again',
        evidence: EVIDENCE('plan', ['plan_draft', 'schedule_baseline', 'budget_baseline']),
      })).status).toBe(422);
      const tDecisions = await api.call('get', `/pmo/stage-gates/decisions?subject_kind=site&subject_id=${tSite.id}`);
      expect(tDecisions.body.map((d: { decision: string }) => d.decision)).toEqual(['go', 'hold', 'go', 'go']);
    } finally {
      await db.query(`INSERT INTO public.settings (key, value, updated_at) VALUES ('pmo.type', '"controlling"'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`); // restore the #3865 seed, never delete it
      const cur = await api.call('get', '/pmo/stage-gates/settings');
      if (cur.status === 200 && cur.body.maturity_target_level !== originalTarget) {
        await api.call('put', '/pmo/stage-gates/settings/maturity',
          { target_level: originalTarget, reason: 'pmo gates test restore' },
          { 'If-Match': `"${cur.body.version}"` });
      }
    }
  });
  it('governance limits + emitter seams (P4/P5): guarded, OFF by default, go-only', async () => {
    const { api } = await adminApi(app, db);
    const site = await makeSite(db);
    const ev = { ...EVIDENCE('idea', ['problem_statement', 'sponsor_named', 'idea_screened', 'sponsor_confirmed']),
      amount: 3000, currency: 'LYD', delegation_role: 'project_manager', cost_deviation_pct: 50 };
    const hasLimits = (await db.query(
      `SELECT to_regprocedure('public.pmo_delegation_check(text,numeric,text)') IS NOT NULL AS ok`)).rows[0].ok;
    if (!hasLimits) {
      // Merge order: without #3865 the seam is a no-op and the decision stands.
      const go = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'limits door absent', evidence: ev,
      });
      expect(go.status).toBe(200);
      return;
    }
    const cfg = { version: 0, enabled: true,
      financial_delegation: { enabled: true, currency: 'LYD',
        bands: { project_manager: 1000, programme_manager: 5000, pmo: 20000, portfolio_board: 100000 },
        require_second_approver_above: null },
      tolerances: { enabled: true, cost_pct: 10, schedule_days: 30, scope_pct: 5, benefit_pct: 10, escalate_to: 'pmo' },
      risk: { enabled: false, appetite: 'low', max_single_exposure: 0, reserve_pct: 0, reserve_release_requires: 'pmo' } };
    await db.query(`INSERT INTO public.settings (key, value, description, updated_at)
      VALUES ('pmo.governance_limits', $1::jsonb, 'P5 gate test', now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [JSON.stringify(cfg)]);
    try {
      const refused = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'above delegation band', evidence: ev,
      });
      expect(refused.status).toBe(422);
      const within = await api.call('post', '/pmo/stage-gates/decisions', {
        gate_key: 'idea', subject_kind: 'site', subject_id: site.id, decision: 'go',
        note: 'within band and tolerance',
        evidence: { ...ev, amount: 500, cost_deviation_pct: 5 },
      });
      expect(within.status, JSON.stringify(within.body)).toBe(200);
    } finally {
      // restore the seeded OFF document whole: leaving sub-switches enabled would leak
      // enforcement into every suite that reads the shared key after this one
      await db.query(`INSERT INTO public.settings (key, value, description, updated_at)
        VALUES ('pmo.governance_limits', $1::jsonb, 'PMO governance limits (P5): financial delegation, exception tolerances, risk appetite/reserve. All enforcement OFF by default.', now())
        ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [JSON.stringify({"version": 0, "enabled": false, "financial_delegation": {"enabled": false, "currency": "LYD", "bands": {"project_manager": 0, "programme_manager": 0, "pmo": 0, "portfolio_board": 0}, "require_second_approver_above": null}, "tolerances": {"enabled": false, "cost_pct": 10, "schedule_days": 30, "scope_pct": 5, "benefit_pct": 10, "escalate_to": "pmo"}, "risk": {"enabled": false, "appetite": "low", "max_single_exposure": 0, "reserve_pct": 0, "reserve_release_requires": "pmo"}, "compliance": {"enabled": false, "required_checks": []}})]);
    }
  });

});
