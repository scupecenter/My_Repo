import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AI_ACTION_CAPABILITIES,
  AI_ACTION_PROPOSAL_ONLY,
  AI_ACTION_REGISTRY,
  aiActionEntry,
  aiActionHardDeny,
  aiActionModeFromUi,
  aiActionUiMode,
  aiActionsEnvLock,
  aiActionsSettingsPutBody,
  aiActionsSettingsView,
  normalizeAiActionsSettings,
  parseAiActionPayload,
  resolveAiActionMode,
} from '../src/ai/ai-actions.rules';
import { AI_CAPABILITY_REGISTRY, capabilityRefusal, normalizeGovernance } from '../src/ai/ai-governance';

/**
 * Governed AI actions backend acceptance (migration 999992): proposal-only
 * AI with can_execute=false hard, per-capability execution modes defaulting
 * to suggest_only, hard-deny surfaces, settings defaults, env lock, caps,
 * typed payloads, and the executor/outbox wiring in source.
 */
const src = join(__dirname, '..', 'src');
const read = (p: string) => readFileSync(join(src, p), 'utf8');
const INTERNAL = ['project_manager'];

describe('can_execute stays hard false', () => {
  it('governance normalisation forces can_execute=false and refusal holds', () => {
    const gov = normalizeGovernance({ capabilities: { switches: { qc: { can_execute: true } } } });
    for (const sw of Object.values(gov.capabilities.switches)) expect(sw.can_execute).toBe(false);
    expect(capabilityRefusal(gov, 'ask', 'can_execute')).toContain('always false');
    for (const e of AI_CAPABILITY_REGISTRY) expect(e.can_execute).toBe(false);
  });
});

describe('action registry', () => {
  it('registers exactly the 4 low + 4 medium + 4 proposal-only capabilities', () => {
    expect(AI_ACTION_CAPABILITIES).toEqual([
      'ticket.classify', 'record.add_tag', 'draft.save_internal', 'reminder.create_self',
      'task.create_draft', 'change_control.create_draft',
      'meeting.extract_action_items',
      'change_control.impact_evaluation', 'change_control.risk_review',
      'change_control.governance_memo',
      'data_gaps.review',
      'notification.send_internal_draft',
    ]);
    expect(AI_ACTION_REGISTRY.filter((e) => e.risk === 'low')).toHaveLength(4);
    expect(AI_ACTION_REGISTRY.filter((e) => e.risk === 'medium')).toHaveLength(8);
    for (const e of AI_ACTION_REGISTRY) {
      expect(e.can_execute, e.capability).toBe(false);
      if (!e.proposal_only) expect(e.reversible, e.capability).toBe(true);
    }
  });

  it('typed payloads are strict and require the ETag version where relevant', () => {
    expect(parseAiActionPayload('ticket.classify',
      { record_id: '00000000-0000-4000-8000-000000000001', category: 'rf', expected_version: 3 }))
      .toMatchObject({ register_key: 'issues', category: 'rf' });
    expect(() => parseAiActionPayload('ticket.classify',
      { record_id: '00000000-0000-4000-8000-000000000001', category: 'rf' })).toThrow();
    expect(() => parseAiActionPayload('record.add_tag',
      { register_key: 'issues', record_id: '00000000-0000-4000-8000-000000000001',
        tag: 'x', expected_version: 1, delete: true })).toThrow();
    expect(() => parseAiActionPayload('reminder.create_self',
      { title: 'call', remind_at: 'not-a-date' })).toThrow();
  });
});

describe('hard deny (403 + audit at the service door)', () => {
  it.each([
    'baseline.approve', 'schedule.reschedule_approved', 'approval.decide',
    'steering.apply', 'what_if.apply', 'finance.pay', 'procurement.order',
    'contract.sign', 'purchase_order.create', 'work_order.issue', 'ipc.certify',
    'invoice.approve', 'role.assign', 'authority.grant', 'support_access.open',
    'updater.run', 'record.delete', 'record.bulk_update', 'report.export',
    'mail.external_send',
  ])('denies %s', (capability) => {
    expect(aiActionHardDeny({ capability, roles: INTERNAL })).not.toBeNull();
  });

  it('denies finance/procurement registers and smuggled payload fields', () => {
    for (const register_key of ['procurement', 'financial_advances', 'invoices', 'contracts']) {
      expect(aiActionHardDeny({ capability: 'record.add_tag', roles: INTERNAL,
        payload: { register_key } })).not.toBeNull();
    }
    expect(aiActionHardDeny({ capability: 'draft.save_internal', roles: INTERNAL,
      payload: { po_id: 'x' } })).not.toBeNull();
    expect(aiActionHardDeny({ capability: 'record.add_tag', roles: INTERNAL,
      payload: { register_key: 'issues' } })).toBeNull();
  });

  it('denies Guest and CONTRACTOR_TEAM_LEADER outright', () => {
    expect(aiActionHardDeny({ capability: 'draft.save_internal', roles: INTERNAL, guest: true })).not.toBeNull();
    for (const role of ['guest_access', 'contractor_team_leader', 'contractor', 'vendor']) {
      expect(aiActionHardDeny({ capability: 'draft.save_internal', roles: [role] }), role).not.toBeNull();
      expect(aiActionHardDeny({ capability: 'draft.save_internal', roles: [...INTERNAL, role] }), role).not.toBeNull();
    }
  });
});

describe('settings defaults and modes', () => {
  it('ships disabled, suggest_only, empty allowlist, TTL 24h, undo 60m', () => {
    const s = normalizeAiActionsSettings(null);
    expect(s.enabled).toBe(false);
    expect(s.auto_allowlist).toEqual([]);
    expect(s.proposal_ttl_hours).toBe(24);
    expect(s.undo_window_minutes).toBe(60);
    const on = normalizeAiActionsSettings({ enabled: true });
    for (const cap of AI_ACTION_CAPABILITIES) {
      expect(resolveAiActionMode({ capability: cap, settings: on,
        envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 }).mode)
        .toBe('suggest_only');
    }
  });

  it('allowlist can only name low-risk reversible capabilities', () => {
    const s = normalizeAiActionsSettings({ enabled: true,
      auto_allowlist: ['ticket.classify', 'task.create_draft', 'nope'] });
    expect(s.auto_allowlist).toEqual(['ticket.classify']);
  });

  it('medium auto_low_risk clamps to confirm_to_run, never auto', () => {
    const s = normalizeAiActionsSettings({ enabled: true,
      modes: { 'task.create_draft': 'auto_low_risk' },
      auto_allowlist: ['task.create_draft'] });
    const d = resolveAiActionMode({ capability: 'task.create_draft', settings: s,
      envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 });
    expect(d).toMatchObject({ mode: 'confirm_to_run', auto: false });
  });

  it('auto needs allowlist + caps; env lock/cost/circuit stop it to suggest_only', () => {
    const base = { enabled: true, modes: { 'ticket.classify': 'auto_low_risk' as const },
      auto_allowlist: ['ticket.classify' as const], max_auto_per_day: 5, max_auto_per_user_hour: 2 };
    const s = normalizeAiActionsSettings(base);
    const ok = resolveAiActionMode({ capability: 'ticket.classify', settings: s,
      envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 });
    expect(ok).toMatchObject({ mode: 'auto_low_risk', auto: true });
    const stops = [
      resolveAiActionMode({ capability: 'ticket.classify',
        settings: normalizeAiActionsSettings({ ...base, auto_allowlist: [] }),
        envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 }),
      resolveAiActionMode({ capability: 'ticket.classify', settings: s,
        envLock: aiActionsEnvLock({ AI_ACTIONS_ENV_LOCK: 'restricted' }),
        auto_today: 0, auto_user_hour: 0 }),
      resolveAiActionMode({ capability: 'ticket.classify', settings: s,
        envLock: aiActionsEnvLock({ AI_ACTIONS_CIRCUIT_BREAKER: 'open' }),
        auto_today: 0, auto_user_hour: 0 }),
      resolveAiActionMode({ capability: 'ticket.classify', settings: s,
        envLock: aiActionsEnvLock({ AI_ACTIONS_COST_CAP_PER_DAY: '10' }),
        auto_today: 0, auto_user_hour: 0, cost_today: 10 }),
      resolveAiActionMode({ capability: 'ticket.classify', settings: s,
        envLock: aiActionsEnvLock({}), auto_today: 5, auto_user_hour: 0 }),
      resolveAiActionMode({ capability: 'ticket.classify', settings: s,
        envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 2 }),
    ];
    for (const d of stops) expect(d).toMatchObject({ mode: 'suggest_only', auto: false });
  });
});

describe('production wiring', () => {
  it('service hard-denies with audit, enqueues via the outbox, never executes inline', () => {
    const svc = read('ai/ai-actions.service.ts');
    expect(svc).toContain('ai_action_hard_deny_audit');
    expect(svc).toContain('commit: true');
    expect(svc).toContain('this.jobs.enqueue');
    expect(svc).toContain('this.db.tx');
    expect(svc).toContain('can_execute: false');
    expect(svc).not.toContain('registers.update');
  });

  it('executor rechecks as acting user and registers the durable handler', () => {
    const ex = read('ai/ai-actions-executor.service.ts');
    expect(ex).toContain('this.jobs.register(AI_ACTION_JOB_KIND');
    expect(ex).toContain('userId: actingUserId');
    expect(ex).toContain('ai_action_claim');
    expect(ex).toContain('ai_action_begin');
    expect(ex).toContain('ai_action_release');
    expect(ex).toContain('resolveAiActionMode');
    expect(ex).toContain('aiActionHardDeny');
  });

  it('migration extends ai_write_requests, forces RLS, seeds settings keys', () => {
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '999992_ai_governed_actions', 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '999992_ai_governed_actions.sql'), 'utf8');
    expect(mirror).toBe(mig);
    expect(mig).toContain('ALTER TABLE public.ai_write_requests FORCE ROW LEVEL SECURITY');
    expect(mig).toContain('CHECK (can_execute = false)');
    expect(mig).toContain("'ai.actions.enabled'");
    expect(mig).toContain("'ai.actions.auto_allowlist'");
    expect(mig).toContain('ai_action_immutable_guard');
    expect(mig).not.toContain('CREATE TABLE IF NOT EXISTS ai_action');
  });
});

describe('integrated web contract (edit / log / settings)', () => {
  it('translates stored modes to the screen names and back', () => {
    expect(aiActionUiMode('suggest_only')).toBe('propose');
    expect(aiActionUiMode('confirm_to_run')).toBe('confirm');
    expect(aiActionUiMode('auto_low_risk')).toBe('auto');
    expect(aiActionModeFromUi('propose')).toBe('suggest_only');
    expect(aiActionModeFromUi('confirm')).toBe('confirm_to_run');
    expect(aiActionModeFromUi('auto')).toBe('auto_low_risk');
    expect(aiActionModeFromUi('off')).toBe('off');
    expect(aiActionModeFromUi('yolo')).toBeNull();
  });

  it('settings view carries caps, catalogue and screen modes; defaults off', () => {
    const view = aiActionsSettingsView(normalizeAiActionsSettings(null)) as {
      enabled: boolean; modes: Record<string, string>;
      caps: { per_user_daily: number; global_daily: number; per_project_daily: number };
      capabilities: { key: string; risk: string; reversible: boolean }[];
      proposal_ttl_hours: number; undo_window_minutes: number;
    };
    expect(view.enabled).toBe(false);
    expect(view.caps).toEqual({ per_user_daily: 20, global_daily: 50, per_project_daily: 100 });
    expect(view.proposal_ttl_hours).toBe(24);
    expect(view.undo_window_minutes).toBe(60);
    expect(view.capabilities).toHaveLength(11);
    expect(view.capabilities.filter((c) => c.risk === 'low')).toHaveLength(4);
    for (const cap of AI_ACTION_CAPABILITIES) expect(view.modes[cap]).toBe('propose');
  });

  it('settings PUT body enforces bounds and a mandatory reason', () => {
    const ok = {
      enabled: true, modes: { 'ticket.classify': 'confirm' }, auto_allowlist: [],
      caps: { per_user_daily: 20, global_daily: 50, per_project_daily: 100 },
      proposal_ttl_hours: 24, undo_window_minutes: 60, reason: 'Enable governed actions',
    };
    expect(aiActionsSettingsPutBody.parse(ok).enabled).toBe(true);
    expect(() => aiActionsSettingsPutBody.parse({ ...ok, enabled: 'yes' })).toThrow();
    expect(() => aiActionsSettingsPutBody.parse({ ...ok, reason: '' })).toThrow();
    expect(() => aiActionsSettingsPutBody.parse({
      ...ok, caps: { ...ok.caps, per_user_daily: 501 } })).toThrow();
    expect(() => aiActionsSettingsPutBody.parse({ ...ok, proposal_ttl_hours: 169 })).toThrow();
    expect(() => aiActionsSettingsPutBody.parse({ ...ok, undo_window_minutes: 1441 })).toThrow();
  });

  it('daily per-user and per-project caps stop auto to suggest_only', () => {
    const s = normalizeAiActionsSettings({
      enabled: true, modes: { 'ticket.classify': 'auto_low_risk' },
      auto_allowlist: ['ticket.classify'],
      caps_per_user_daily: 3, caps_per_project_daily: 4,
    });
    const base = { capability: 'ticket.classify' as const, settings: s,
      envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 };
    expect(resolveAiActionMode({ ...base, auto_user_day: 3, auto_project_day: 0 }))
      .toMatchObject({ mode: 'suggest_only', auto: false });
    expect(resolveAiActionMode({ ...base, auto_user_day: 0, auto_project_day: 4 }))
      .toMatchObject({ mode: 'suggest_only', auto: false });
    expect(resolveAiActionMode({ ...base, auto_user_day: 2, auto_project_day: 3 }))
      .toMatchObject({ mode: 'auto_low_risk', auto: true });
  });

  it('controller and service expose edit, log and settings doors', () => {
    const ctl = read('ai/ai-actions.controller.ts');
    for (const route of ['ai/actions/proposals/:id/edit', 'ai/actions/log', 'ai/actions/settings']) {
      expect(ctl).toContain(route);
    }
    const svc = read('ai/ai-actions.service.ts');
    expect(svc).toContain('ai_action_edit');
    expect(svc).toContain('ai_action_log');
    expect(svc).toContain('admin_save_setting');
    expect(svc).toContain('can_view_log');
    // edit revalidates the typed payload and rechecks hard-deny
    expect(svc).toContain('parseAiActionPayload(capability, merged)');
  });

  it('migration adds edit/log/settings doors and the daily cap keys', () => {
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '999992_ai_governed_actions', 'migration.sql'), 'utf8');
    for (const needle of ['ai_action_edit', 'ai_action_log', 'ai_action_can_view_log',
      'ai_actions_settings_state_json', 'edited_payload',
      "'ai.actions.caps.per_user_daily'", "'ai.actions.caps.per_project_daily'",
      'admin_delete_setting']) {
      expect(mig).toContain(needle);
    }
  });
});

describe('change_control.create_draft typed fields (999695)', () => {
  it('accepts typed register fields only', () => {
    expect(parseAiActionPayload('change_control.create_draft',
      { title: 'Move milestone', change_type: 'Schedule Change', field_item: 'M1',
        old_value: '2026-01-01', new_value: '2026-01-15', reason: 'delay' }))
      .toMatchObject({ change_type: 'Schedule Change', field_item: 'M1' });
  });
  it('negative: free-form data / status smuggling refuses', () => {
    expect(() => parseAiActionPayload('change_control.create_draft',
      { title: 'x', data: { status: 'approved' } })).toThrow();
    expect(() => parseAiActionPayload('change_control.create_draft',
      { title: 'x', status: 'approved' })).toThrow();
    expect(aiActionHardDeny({ capability: 'change_control.create_draft', roles: INTERNAL,
      payload: { title: 'x', state: 'approved' } })).not.toBeNull();
  });
  it('executor maps real register fields and undo never stomps a human move', () => {
    const exec = read('ai/ai-actions-executor.service.ts');
    for (const needle of ['AI-DRAFT-', 'change_type:', 'field_item:', 'request_date:',
      'ai_draft: true', 'withdrawn: "Yes"', 'undo refused']) {
      expect(exec).toContain(needle);
    }
    expect(exec).not.toContain('...((p.data ?? {}) as Json)');
  });
});

describe('change_control proposal-only: Impact Evaluation, Risk Review, Governance Memo', () => {
  const NAMED = [
    ['change_control.impact_evaluation', 'Impact Evaluation'],
    ['change_control.risk_review', 'Risk Review'],
    ['change_control.governance_memo', 'Governance Memo'],
  ] as const;
  const REC = '00000000-0000-4000-8000-0000000000cc';

  it('registered by name, proposal-only hard, can_execute=false, no execution path', () => {
    expect(AI_ACTION_PROPOSAL_ONLY).toEqual([...NAMED.map(([cap]) => cap), 'data_gaps.review']);
    for (const [cap, label] of NAMED) {
      const e = aiActionEntry(cap)!;
      expect(e.label, cap).toBe(label);
      expect(e.proposal_only, cap).toBe(true);
      expect(e.can_execute, cap).toBe(false);
      expect(e.reversible, cap).toBe(false);
      expect(e.undo, cap).toBe('none');
      expect(e.registry_layer, cap).toBe('registers');
      expect(e.registry_capability, cap).toBe('change_control_review');
      // Internal roles may propose; external parties are hard-denied.
      expect(aiActionHardDeny({ capability: cap, roles: INTERNAL }), cap).toBeNull();
      expect(aiActionHardDeny({ capability: cap, roles: ['contractor'] }), cap).not.toBeNull();
      expect(aiActionHardDeny({ capability: cap, roles: INTERNAL, guest: true }), cap).not.toBeNull();
    }
  });

  it('negative: confirm/auto settings clamp to suggest_only, never auto, never allowlisted', () => {
    for (const [cap] of NAMED) {
      for (const mode of ['confirm_to_run', 'auto_low_risk'] as const) {
        const s = normalizeAiActionsSettings({ enabled: true,
          modes: { [cap]: mode }, auto_allowlist: [cap] });
        expect(s.auto_allowlist, cap).toEqual([]);
        const d = resolveAiActionMode({ capability: cap, settings: s,
          envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 });
        expect(d, `${cap} ${mode}`).toMatchObject({ mode: 'suggest_only', auto: false });
        expect(d.reason).toContain('proposal-only');
      }
      const off = normalizeAiActionsSettings({ enabled: true, modes: { [cap]: 'off' } });
      expect(resolveAiActionMode({ capability: cap, settings: off,
        envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 }).mode).toBe('off');
    }
  });

  it('typed payloads cite deterministic inputs and refuse smuggled execution fields', () => {
    expect(parseAiActionPayload('change_control.impact_evaluation', {
      change_record_id: REC, title: 'Impact', summary: 'Schedule +5d per CPM.',
      impact_areas: ['schedule', 'cost'],
      deterministic_inputs: [{ source: 'cpm_engine', value: 'float_days=-5' }],
    })).toMatchObject({ impact_areas: ['schedule', 'cost'] });
    expect(parseAiActionPayload('change_control.risk_review', {
      change_record_id: REC, title: 'Risks', summary: 'Two open high risks.',
      risk_record_ids: [REC],
    })).toMatchObject({ risk_record_ids: [REC] });
    expect(parseAiActionPayload('change_control.governance_memo', {
      change_record_id: REC, title: 'Memo', body: 'For the CCB to settle.',
      audience: 'ccb',
    })).toMatchObject({ audience: 'ccb' });
    for (const [cap] of NAMED) {
      expect(() => parseAiActionPayload(cap,
        { change_record_id: REC, title: 'x', summary: 'y', body: 'z',
          impact_areas: ['scope'], status: 'approved' }), cap).toThrow();
      expect(aiActionHardDeny({ capability: cap, roles: INTERNAL,
        payload: { approved: true } }), cap).not.toBeNull();
    }
  });

  it('citations mandatory and confirm/execute refused at service, executor and DB layers', () => {
    const svc = read('ai/ai-actions.service.ts');
    expect(svc).toContain('proposal_only && !(b.citations?.length)');
    expect(svc).toContain('requires citations from the registers/deterministic engine');
    expect(svc).toContain('confirm/auto can never be set');
    const exec = read('ai/ai-actions-executor.service.ts');
    expect(exec).toContain('entry?.proposal_only');
    expect(exec).toContain('never executes');
    // No executor apply case exists for the three: no direct execution.
    for (const [cap] of NAMED) expect(exec).not.toContain(`case "${cap}"`);
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '999992_ai_governed_actions', 'migration.sql'), 'utf8');
    for (const [cap, label] of NAMED) {
      expect(mig).toContain(`'ai.actions.modes.${cap}'`);
      expect(mig).toContain(label);
    }
    expect(mig).toContain('can never be confirmed into execution');
    expect(mig).toContain('is proposal-only and requires citations');
    expect(mig).toContain("p_mode := 'suggest_only'; p_auto := false;");
  });
});

describe('data_gaps.review: optional advisory AI layer over the deterministic engine', () => {
  it('proposal-only hard, can_execute=false, HITL, external parties hard-denied (403 path)', () => {
    const e = aiActionEntry('data_gaps.review')!;
    expect(e.proposal_only).toBe(true);
    expect(e.can_execute).toBe(false);
    expect(e.reversible).toBe(false);
    expect(e.undo).toBe('none');
    expect(e.registry_capability).toBe('data_gaps_review');
    expect(aiActionHardDeny({ capability: 'data_gaps.review', roles: INTERNAL })).toBeNull();
    expect(aiActionHardDeny({ capability: 'data_gaps.review', roles: ['contractor'] })).not.toBeNull();
    expect(aiActionHardDeny({ capability: 'data_gaps.review', roles: INTERNAL, guest: true })).not.toBeNull();
    expect(aiActionHardDeny({ capability: 'data_gaps.review', roles: INTERNAL,
      payload: { approved: true } })).not.toBeNull();
  });

  it('confirm/auto clamp to suggest_only; off stays off and never blocks the engine', () => {
    for (const mode of ['confirm_to_run', 'auto_low_risk'] as const) {
      const s = normalizeAiActionsSettings({ enabled: true,
        modes: { 'data_gaps.review': mode }, auto_allowlist: ['data_gaps.review'] });
      expect(s.auto_allowlist).toEqual([]);
      const d = resolveAiActionMode({ capability: 'data_gaps.review', settings: s,
        envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 });
      expect(d).toMatchObject({ mode: 'suggest_only', auto: false });
    }
    const off = normalizeAiActionsSettings({ enabled: false, modes: { 'data_gaps.review': 'off' } });
    expect(resolveAiActionMode({ capability: 'data_gaps.review', settings: off,
      envLock: aiActionsEnvLock({}), auto_today: 0, auto_user_hour: 0 }).mode).toBe('off');
    // The deterministic engine has no AI dependency: the migration seeds and
    // evaluates data_gaps without reading any ai.* setting.
    const mig = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202701021245_data_gaps_alert_defaults', 'migration.sql'), 'utf8');
    const engine = mig.split('-- 6. AI read scope')[0]!;
    expect(engine).not.toContain('ai_cfg');
    expect(engine).not.toContain('ai.actions');
    expect(mig).toContain("'ai.actions.modes.data_gaps.review'");
    expect(mig).toContain('ai_read.data_gaps');
  });

  it('typed payload: ten domains and seven rule types, no site/finding/input ceiling, execution fields refused', () => {
    const many = Array.from({ length: 6000 }, (_v, i) =>
      `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    expect(parseAiActionPayload('data_gaps.review', {
      region_id: 7,
      title: 'Gaps', summary: 'Complete delivery scenarios first.',
      gap_kinds: ['delivery_scenario_missing'],
      domains: ['sites', 'task_instances', 'register_records', 'register_links', 'document_slots',
        'document_files', 'site_gate_state', 'approvals', 'users', 'assignments'],
      rule_types: ['required_missing', 'stale', 'inconsistent', 'orphan_link', 'expired', 'unassigned', 'overdue'],
      finding_ids: many, site_ids: many,
      deterministic_inputs: Array.from({ length: 500 }, (_v, i) => ({ source: 'data_gaps', value: `count=${i}` })),
    })).toMatchObject({ region_id: 7, gap_kinds: ['delivery_scenario_missing'] });
    const svc = read('ai/ai-actions.service.ts');
    expect(svc).toContain('Data gaps review proposals need the explicit ai.view permission');
    expect(() => parseAiActionPayload('data_gaps.review', {
      title: 'x', summary: 'y', gap_kinds: ['delivery_scenario_missing'], status: 'approved',
    })).toThrow();
    const exec = read('ai/ai-actions-executor.service.ts');
    expect(exec).not.toContain('case "data_gaps.review"');
  });
});
