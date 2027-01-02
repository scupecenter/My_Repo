import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  AI_CAPABILITY_REGISTRY,
  askCapabilityForContext,
  askCapabilityGateRefusal,
  askDoorCapability,
  capabilityRegistryRefusal,
  customRegisterCapabilityEntry,
  customRegisterCapabilityRefusal,
  normalizeGovernance,
  validateGovernance,
} from '../src/ai/ai-governance';
import { AskService } from '../src/ask/ask.service';
import { ConnectAskService } from '../src/connect-ask/connect-ask.service';
import { AiAskService } from '../src/ai/ai-ask.service';
import { AiService } from '../src/ai/ai.service';

/**
 * Coding point 1 acceptance: the capability registry enumerates register
 * review explicitly -- the 16 registers of
 * pmis/docs/spec/registers-and-streams.md sections 3.1-3.16, plus fleet/custody
 * as two separate entries (car_dispatcher section 3.20, financial_advances
 * section 3.21), 16+2 in total -- and the gate has a production caller on the
 * Ask doors. Every entry stays proposal/draft only: can_execute=false (HITL).
 */
const REGISTER_KEYS_16 = [
  'rf_design', // 3.1
  'acquisition', // 3.2
  'procurement', // 3.3
  'contractors', // 3.4
  'gecol', // 3.5
  'hlc', // 3.6
  'permits_hse', // 3.7
  'warehouse', // 3.8
  'quality', // 3.9
  'change_control', // 3.10
  'readiness_handover', // 3.11
  'issues', // 3.12
  'risks', // 3.13
  'as_built', // 3.14
  'meetings', // 3.15
  'dismantle', // 3.16
] as const;
const FLEET_CUSTODY_KEYS = ['car_dispatcher', 'financial_advances'] as const; // 3.20, 3.21
const INTERNAL = ['project_manager'];

describe('capability registry: explicit register enumeration (16+2)', () => {
  it('registers each of the 16 registers explicitly, in spec order', () => {
    const registerEntries = AI_CAPABILITY_REGISTRY.filter((e) => e.layer === 'registers');
    expect(registerEntries.map((e) => e.register_key)).toEqual([
      ...REGISTER_KEYS_16,
      ...FLEET_CUSTODY_KEYS,
    ]);
    for (const key of REGISTER_KEYS_16) {
      const entry = AI_CAPABILITY_REGISTRY.find(
        (e) => e.layer === 'registers' && e.register_key === key,
      );
      expect(entry, key).toBeDefined();
      expect(entry!.capability).toBe(`${key}_review`);
      expect(entry!.output).toBe('proposal');
      expect(entry!.role_scope).toBe('internal_only');
      expect(entry!.can_execute).toBe(false);
      expect(entry!.approval).toBe('human');
    }
  });

  it('keeps fleet/custody as two separate entries beside the 16, not inside them', () => {
    for (const key of FLEET_CUSTODY_KEYS) {
      expect(REGISTER_KEYS_16 as readonly string[]).not.toContain(key);
      const entry = AI_CAPABILITY_REGISTRY.find(
        (e) => e.layer === 'registers' && e.register_key === key,
      );
      expect(entry, key).toBeDefined();
      expect(entry!.capability).toBe(`${key}_review`);
      expect(entry!.can_execute).toBe(false);
    }
    // No generic or combined entry remains to fall back to.
    const capabilities = AI_CAPABILITY_REGISTRY.map((e) => e.capability);
    expect(capabilities).not.toContain('register_review');
    expect(capabilities).not.toContain('fleet_custody_review');
    expect(AI_CAPABILITY_REGISTRY.filter((e) => e.layer === 'registers')).toHaveLength(18);
  });

  it('every entry is unique per layer/capability and never grants execution', () => {
    const pairs = AI_CAPABILITY_REGISTRY.map((e) => `${e.layer}/${e.capability}`);
    expect(new Set(pairs).size).toBe(pairs.length);
    expect(AI_CAPABILITY_REGISTRY).toHaveLength(26);
    for (const entry of AI_CAPABILITY_REGISTRY) {
      expect(entry.can_execute, `${entry.layer}/${entry.capability}`).toBe(false);
      expect(entry.role_scope).toBe('internal_only');
    }
  });
});

describe('capability registry gate: fail-closed', () => {
  it('allows an internal role on every one of the 16+2 register entries', () => {
    for (const key of [...REGISTER_KEYS_16, ...FLEET_CUSTODY_KEYS]) {
      expect(capabilityRegistryRefusal('registers', `${key}_review`, INTERNAL), key).toBeNull();
    }
  });

  it('refuses external parties on a registered entry', () => {
    for (const role of ['contractor', 'vendor', 'guest_access', 'contractor_team_leader', 'supplier']) {
      expect(capabilityRegistryRefusal('registers', 'risks_review', [role]), role).not.toBeNull();
      // An external role beside an internal one is still refused.
      expect(capabilityRegistryRefusal('registers', 'risks_review', [...INTERNAL, role]), role).not.toBeNull();
    }
  });

  it('refuses a caller with no internal role', () => {
    expect(capabilityRegistryRefusal('registers', 'risks_review', [])).not.toBeNull();
    expect(capabilityRegistryRefusal('registers', 'risks_review', null)).not.toBeNull();
    expect(capabilityRegistryRefusal('registers', 'risks_review', undefined)).not.toBeNull();
  });

  it('refuses any unregistered layer/capability pair', () => {
    expect(capabilityRegistryRefusal('registers', 'unknown_register_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('registers', 'register_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('registers', 'fleet_custody_review', INTERNAL)).toContain('not in the capability registry');
    // A registered capability under the wrong layer is not registered there.
    expect(capabilityRegistryRefusal('pmo', 'risks_review', INTERNAL)).toContain('not in the capability registry');
    expect(capabilityRegistryRefusal('unknown', 'unknown', INTERNAL)).toContain('not in the capability registry');
  });
});

describe('ask context to capability mapping', () => {
  it('a named register_key maps to that register entry, listed or not', () => {
    expect(askCapabilityForContext({ surface: 'register', filters: { register_key: 'gecol' } }))
      .toEqual({ layer: 'registers', capability: 'gecol_review' });
    expect(askCapabilityForContext({ surface: 'global', filters: { register_key: 'car_dispatcher' } }))
      .toEqual({ layer: 'registers', capability: 'car_dispatcher_review' });
    const unlisted = askCapabilityForContext({ surface: 'register', filters: { register_key: 'cement' } });
    expect(capabilityRegistryRefusal(unlisted.layer, unlisted.capability, INTERNAL)).not.toBeNull();
  });

  it('the register surface without a register_key is refused fail-closed', () => {
    const gate = askCapabilityForContext({ surface: 'register', filters: {} });
    expect(capabilityRegistryRefusal(gate.layer, gate.capability, INTERNAL)).not.toBeNull();
  });

  it('known surfaces map to registered entries; an unknown surface does not', () => {
    const cases: [string, string, string][] = [
      ['global', 'project', 'project_draft'],
      ['record', 'project', 'project_draft'],
      ['warehouse', 'registers', 'warehouse_review'],
      ['dashboard', 'pmo', 'portfolio_evaluation'],
      ['report', 'steering', 'steering_report_audit'],
      ['connect', 'mobile_connect', 'connect_ask'],
      ['mobile', 'mobile_connect', 'connect_ask'],
    ];
    for (const [surface, layer, capability] of cases) {
      expect(askCapabilityForContext({ surface }), surface).toEqual({ layer, capability });
      expect(capabilityRegistryRefusal(layer, capability, INTERNAL), surface).toBeNull();
    }
    expect(askCapabilityForContext(undefined)).toEqual({ layer: 'project', capability: 'project_draft' });
    const unknown = askCapabilityForContext({ surface: 'no_such_surface' });
    expect(capabilityRegistryRefusal(unknown.layer, unknown.capability, INTERNAL)).not.toBeNull();
  });
});

describe('production caller wiring', () => {
  const src = join(__dirname, '..', 'src');
  const askService = readFileSync(join(src, 'ai', 'ai-ask.service.ts'), 'utf8');
  const engine = readFileSync(join(src, 'ask', 'ask.service.ts'), 'utf8');
  const connect = readFileSync(join(src, 'connect-ask', 'connect-ask.service.ts'), 'utf8');
  const aiService = readFileSync(join(src, 'ai', 'ai.service.ts'), 'utf8');
  const dbCall = readFileSync(join(src, 'db', 'db-call.service.ts'), 'utf8');

  it('AiAskService.ask and answerConnectThread run the registry gate at entry', () => {
    expect(askService).toContain('askCapabilityGateRefusal(null, door, context, roles)');
    expect(askService).toContain('await this.ai.governanceSettings()');
    // ask(): the pair comes from the validated context envelope, one door map.
    expect(askService).toContain('await this.assertCapabilityGate("ai-ask", b.context, roles)');
    // A prior session context is gated on the same roles before re-read.
    expect(askService).toContain('await this.assertCapabilityGate("ai-ask", priorContext, roles)');
    // answerConnectThread(): the registered connect_ask entry.
    expect(askService).toContain('await this.assertCapabilityGate("connect-ask", null, roles)');
  });

  it('every Ask door runs the same registry gate at entry, no door weaker', () => {
    // POST /ask at its entry, under the pair its context names.
    expect(engine).toContain("await this.assertCapabilityGate('ask', ctx, roles)");
    // The one engine gates again under the delegating door, so delegation
    // can never answer past a refused capability.
    expect(engine).toContain("await this.assertCapabilityGate(opts.door ?? 'ask', input.context, roles)");
    // Connect thread answering gates before the thread history is read.
    expect(engine).toContain("await this.assertCapabilityGate('connect-ask', null, roles)");
    expect(engine).toContain('askCapabilityGateRefusal(door, context, roles, { raw: cfg?.governance })');
    // Item 20: the one allowed ../ai import is the AiService class for static DI.
    expect(engine).toContain("import { AiService } from '../ai/ai.service';");
    expect(engine).not.toMatch(/from ['"]\.\.\/ai\/(?!ai\.service['"])/);
    // POST /connect/ask/questions gates before queueing: the one 403,
    // never a queued question answered written:false.
    expect(connect).toContain("askCapabilityGateRefusal(null, 'connect-ask', null, roles)");
    expect(connect).toContain("normalizeGovernance(cfgRows[0]?.r?.governance), 'connect-ask', null, roles");
    expect(connect.indexOf("normalizeGovernance(cfgRows[0]?.r?.governance), 'connect-ask', null, roles"))
      .toBeLessThan(connect.indexOf('ask_ask('));
    // The model doors cannot bypass it either: runFeature (every feature,
    // not only ask) and runWrite run the registry gate on the
    // server-resolved caller roles.
    expect(aiService).toContain('capabilityRegistryRefusal("project", "project_draft", caller.roles)');
    expect(aiService).not.toContain('if (feature === "ask") {');
    // The Ask sub-doors run the same gate at entry, none weaker.
    expect(engine).toContain("await this.assertCapabilityGate('ask', { surface: 'report' }, roles)");
    expect(engine).toContain("await this.assertCapabilityGate('ask', { surface: 'initiation' }, roles)");
    expect(engine).toContain('ASK_SUPPORT_SURFACES as readonly string[]');
    expect(engine).toContain("await this.assertCapabilityGate('ask', null, roles)");
  });

  it('the door map is one map: connect always connect_ask, others by context', () => {
    expect(askDoorCapability('connect-ask', { surface: 'global' }))
      .toEqual({ layer: 'mobile_connect', capability: 'connect_ask' });
    expect(askDoorCapability('ask', { surface: 'register', filters: { register_key: 'risks' } }))
      .toEqual({ layer: 'registers', capability: 'risks_review' });
    expect(askDoorCapability('ai-ask', undefined))
      .toEqual({ layer: 'project', capability: 'project_draft' });
    // Every documented Ask surface maps to a registered entry.
    for (const surface of ['tables', 'forms', 'maps', 'field', 'reports', 'settings',
      'records', 'centres', 'projects', 'tasks', 'documents', 'dashboard', 'pmo']) {
      const gate = askDoorCapability('ask', { surface });
      expect(capabilityRegistryRefusal(gate.layer, gate.capability, INTERNAL), surface).toBeNull();
    }
  });

  it('roles are the server-resolved ones from the db door, never the body', () => {
    expect(askService).toContain('const roles = await assertAskCallerInternal(this.db.tx, auth)');
    expect(dbCall).toContain('Promise<string[]>');
    expect(dbCall).toContain('return roles;');
  });
});

/**
 * Negative door proof (band 2): a refused capability -- an unregistered
 * register, or a caller with no internal role (the registry grants that
 * caller nothing, fail-closed) -- is the one 403 at EVERY Ask door
 * (POST /ask, POST /ai/ask, POST /connect/ask/questions) and at the one
 * engine behind them, before scope, queueing, selection reads, audit or
 * any model call. can_execute stays false everywhere (HITL).
 */
describe('negative: refused capability is 403 at every Ask door', () => {
  const auth = { user: { id: 'u1' }, state: {} } as never;
  const sqlText = (arg: unknown): string =>
    Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
  // Only the server-resolved roles query may run; anything downstream of
  // the gate (scope, features, queue, audit) fails the test by throwing.
  // Governance with the Ask capability family (writing) switched off by an
  // admin, enforcement on: the band-2 disabled-capability case. A stored
  // switches object names writing explicitly; can_execute stays false.
  const disabledGovernance = {
    capabilities: {
      enabled: true, enforced: true,
      switches: { writing: { enabled: false, approval: 'human', can_read: true, can_review: true, can_draft: true, can_execute: false } },
    },
  };
  const rolesOnlyDb = (roles: string[], seen: string[], governance?: unknown) => ({
    inRequestTx: false,
    tx: {
      $queryRaw: async (arg: unknown) => {
        const sql = sqlText(arg);
        seen.push(sql);
        if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles }];
        if (governance !== undefined && sql.includes('ai_cfg()')) return [{ r: { governance } }];
        throw new Error(`downstream reached past the registry gate: ${sql}`);
      },
      $executeRaw: async () => { throw new Error('audit/write reached past the registry gate'); },
    },
  });
  const expect403 = async (run: Promise<unknown>) => {
    const err = await run.then(
      () => { throw new Error('door answered past a refused capability'); },
      (e: unknown) => e as { code?: string; getStatus?: () => number },
    );
    expect(err.code).toBe('action_forbidden');
    expect(err.getStatus?.()).toBe(403);
  };

  it('POST /ask: no internal role, and an unregistered register, both 403 at entry', async () => {
    // 'cement' is a well-formed dynamic custom register_key with no static
    // entry: the registry-only pre-check defers it to the governance-loaded
    // check, which refuses it fail-closed while the custom-register policy
    // is not activated (the closed default below) -- so that one case reads
    // roles + ai_cfg() only, still before scope/features/engine.
    for (const [roles, body, reads] of [
      [[], { question: 'How many sites are there?' }, 1],
      [INTERNAL, { question: 'Review this register', context: { surface: 'register', filters: { register_key: 'cement' } } }, 2],
      [INTERNAL, { question: 'Review this register', context: { surface: 'register' } }, 1],
    ] as [string[], Record<string, unknown>, number][]) {
      const seen: string[] = [];
      const svc = new AskService(
        rolesOnlyDb(roles, seen, {}) as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
      );
      await expect403(svc.ask(auth, body));
      expect(seen).toHaveLength(reads); // roles (+ ai_cfg for a custom key): no scope/features/engine query
      if (reads === 2) expect(seen[1]).toContain('ai_cfg()');
    }
  });

  it('POST /ai/ask: no internal role, and an unregistered register, both 403 at entry', async () => {
    for (const [roles, body] of [
      [[], { question: 'How many sites are there?' }],
      [INTERNAL, { question: 'Review this register', context: { surface: 'register', filters: { register_key: 'cement' } } }],
    ] as [string[], Record<string, unknown>][]) {
      const seen: string[] = [];
      const reached = async () => { throw new Error('reader/model reached past the registry gate'); };
      const svc = new AiAskService(
        { visibleRecords: reached, askRecords: reached, openRecords: reached } as never,
        // Closed-default governance: a well-formed custom register_key
        // ('cement') is deferred by the pre-check to this loaded check,
        // which refuses it while the custom-register policy is inactive.
        { askSettings: reached, runFeature: reached, governanceSettings: async () => normalizeGovernance(undefined) } as never,
        rolesOnlyDb(roles, seen) as never, {} as never,
      );
      await expect403(svc.ask(auth, body));
      expect(seen).toHaveLength(1); // roles only; governance via AiService
    }
  });

  it('POST /connect/ask/questions: no internal role is 403 before queueing', async () => {
    const seen: string[] = [];
    const svc = new ConnectAskService(rolesOnlyDb([], seen) as never, {} as never, {} as never);
    await expect403(svc.ask(auth, { question: 'Where is site X?' }));
    expect(seen).toHaveLength(1); // never queued, never audited
  });

  it('the one engine refuses a delegated refused capability on every door id', async () => {
    for (const door of ['ask', 'ai-ask', 'connect-ask'] as const) {
      const seen: string[] = [];
      const svc = new AskService(
        rolesOnlyDb([], seen) as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
      );
      await expect403(svc.answerQuestion(auth, { question: 'How many sites are there?' }, undefined, true, { door }));
      expect(seen).toHaveLength(1);
    }
    // Connect thread answering: refused before the thread history is read.
    const seen: string[] = [];
    const svc = new AskService(
      rolesOnlyDb([], seen) as never, {} as never, {} as never, {} as never,
      {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
    );
    await expect403(svc.answerConnectThread(auth, {
      thread_id: '11111111-1111-4111-8111-111111111111', question: 'Where is site X?',
    }));
    expect(seen).toHaveLength(1);
  });

  it('the Ask sub-doors refuse a caller with no internal role before any downstream read', async () => {
    const doors: [string, (svc: AskService) => Promise<unknown>][] = [
      ['pmi-report-context', (svc) => svc.pmiReportContext(auth, {})],
      ['initiation-proposal', (svc) => svc.initiationProposal(auth, {})],
      ['supporting-draft', (svc) => svc.supportingDraft(auth, { surface: 'risks' })],
      ['extensions', (svc) => svc.extension(auth, { action: 'writing' })],
    ];
    for (const [name, run] of doors) {
      const seen: string[] = [];
      const svc = new AskService(
        rolesOnlyDb([], seen) as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
      );
      await expect403(run(svc));
      expect(seen, name).toHaveLength(1); // roles only: no switch/scope/model query
    }
  });

  it('a switched-off Ask capability is 403 at every Ask door, internal role notwithstanding', async () => {
    // The one gate function itself: registered + internal, but writing off.
    const gov = normalizeGovernance(disabledGovernance);
    expect(gov.capabilities.switches.writing.enabled).toBe(false);
    expect(gov.capabilities.switches.writing.can_execute).toBe(false);
    for (const door of ['ask', 'ai-ask', 'connect-ask'] as const)
      expect(askCapabilityGateRefusal(gov, door, null, INTERNAL), door)
        .toContain('AI capability writing is off');
    // can_draft withdrawn (switch on) refuses the same way.
    const noDraft = normalizeGovernance({
      capabilities: { enabled: true, enforced: true, switches: { writing: { enabled: true, can_draft: false } } },
    });
    expect(askCapabilityGateRefusal(noDraft, 'ask', null, INTERNAL)).toContain('does not grant can_draft');
    // Capability on (defaults): the same internal caller passes the gate.
    expect(askCapabilityGateRefusal(normalizeGovernance(undefined), 'ask', null, INTERNAL)).toBeNull();

    // POST /ask: roles + governance reads only, no scope/features/engine.
    {
      const seen: string[] = [];
      const svc = new AskService(
        rolesOnlyDb(INTERNAL, seen, disabledGovernance) as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
      );
      await expect403(svc.ask(auth, { question: 'How many sites are there?' }));
      expect(seen).toHaveLength(2);
      expect(seen[1]).toContain('ai_cfg()');
    }
    // POST /ai/ask: refused before scope, selection reads or the model.
    {
      const seen: string[] = [];
      const reached = async () => { throw new Error('reader/model reached past the registry gate'); };
      const svc = new AiAskService(
        { visibleRecords: reached, askRecords: reached, openRecords: reached } as never,
        { askSettings: reached, runFeature: reached, governanceSettings: async () => gov } as never,
        rolesOnlyDb(INTERNAL, seen, disabledGovernance) as never, {} as never,
      );
      await expect403(svc.ask(auth, { question: 'How many sites are there?' }));
      expect(seen).toHaveLength(1); // roles only; governance via AiService
    }
    // POST /connect/ask/questions: refused before queueing, never written:false.
    {
      const seen: string[] = [];
      const svc = new ConnectAskService(rolesOnlyDb(INTERNAL, seen, disabledGovernance) as never, {} as never, {} as never);
      await expect403(svc.ask(auth, { question: 'Where is site X?' }));
      expect(seen).toHaveLength(2);
      expect(seen[1]).toContain('ai_cfg()');
    }
    // The one engine behind the doors refuses a delegated disabled capability.
    for (const door of ['ask', 'ai-ask', 'connect-ask'] as const) {
      const seen: string[] = [];
      const svc = new AskService(
        rolesOnlyDb(INTERNAL, seen, disabledGovernance) as never, {} as never, {} as never, {} as never,
        {} as never, {} as never, {} as never, { write: async () => undefined } as never, {} as never,
      );
      await expect403(svc.answerQuestion(auth, { question: 'How many sites are there?' }, undefined, true, { door }));
      expect(seen, door).toHaveLength(2);
    }
  });

  it('a switched-off Ask capability is refused for every enabled/enforced flag combination', () => {
    // Negative flag-matrix proof: capabilityRefusal alone is inert unless
    // capabilities.enabled && capabilities.enforced, so the Ask gate must
    // not let a switched-off writing capability through when either flag
    // is off. Only enabled && enforced with the switch on passes.
    for (const enabled of [true, false]) {
      for (const enforced of [true, false]) {
        const label = `enabled=${enabled} enforced=${enforced}`;
        const switchedOff = normalizeGovernance({
          capabilities: {
            enabled, enforced,
            switches: { writing: { enabled: false, approval: 'human', can_read: true, can_review: true, can_draft: true, can_execute: false } },
          },
        });
        for (const door of ['ask', 'ai-ask', 'connect-ask'] as const)
          expect(askCapabilityGateRefusal(switchedOff, door, null, INTERNAL), `${label} ${door}`)
            .toContain('AI capability writing is off');
        // Switch on but a section flag off is refused too: the gate is
        // fail-closed unless enforcement itself is switched on.
        const switchedOn = normalizeGovernance({
          capabilities: {
            enabled, enforced,
            switches: { writing: { enabled: true, approval: 'human', can_read: true, can_review: true, can_draft: true, can_execute: false } },
          },
        });
        const refusal = askCapabilityGateRefusal(switchedOn, 'ask', null, INTERNAL);
        if (enabled && enforced) expect(refusal, label).toBeNull();
        else expect(refusal, label).toContain('AI capability writing is off');
        expect(switchedOn.capabilities.switches.writing.can_execute, label).toBe(false);
      }
    }
  });

  it('runFeature (any feature) and runWrite refuse a caller with no internal role', async () => {
    // Only the caller-context queries may run; keys/config/model are downstream.
    const callerOnlyDb = (seen: string[]) => ({
      inRequestTx: false,
      tx: {
        $queryRaw: async (arg: unknown) => {
          const sql = sqlText(arg);
          seen.push(sql);
          if (sql.includes('user_role_assignments'))
            return [{ user_id: 'u1', roles: [], is_admin: false }];
          if (sql.includes('project_directory_json')) return [{ r: {} }];
          throw new Error(`downstream reached past the registry gate: ${sql}`);
        },
        $executeRaw: async () => { throw new Error('write reached past the registry gate'); },
      },
    });
    for (const run of [
      (svc: AiService) => svc.runFeature('ask', 'How many sites are there?'),
      (svc: AiService) => svc.runFeature('summarize', 'Summarize this.'),
      (svc: AiService) => svc.runFeature('draft_text', 'Draft this.'),
      (svc: AiService) => svc.runWrite('project', 'Draft a proposal.'),
    ]) {
      const seen: string[] = [];
      const svc = new AiService(
        callerOnlyDb(seen) as never, {} as never, {} as never, {} as never, {} as never, {} as never,
      );
      await expect403(run(svc));
      expect(seen).toHaveLength(2); // caller context only
    }
  });
});

describe('custom registers: general fail-closed AI capability policy', () => {
  const KEY = 'site_survey_custom';
  const ctx = { surface: 'register', filters: { register_key: KEY } };
  const activated = () => normalizeGovernance({
    capabilities: { custom_registers: { enabled: true, register_keys: [KEY] } },
  });

  it('negative: refused when the policy is not activated (default, off, unnamed, malformed)', () => {
    // Default governance: policy shipped closed.
    expect(normalizeGovernance(null).capabilities.custom_registers)
      .toEqual({ enabled: false, register_keys: [] });
    expect(customRegisterCapabilityRefusal(normalizeGovernance(null), KEY, INTERNAL))
      .toContain('is not activated');
    expect(askCapabilityGateRefusal(normalizeGovernance(null), 'ask', ctx, INTERNAL))
      .toContain('is not activated');
    expect(askCapabilityGateRefusal(normalizeGovernance(null), 'ai-ask', ctx, INTERNAL))
      .toContain('is not activated');
    // Enabled but this register not named: still refused.
    const unnamed = normalizeGovernance({
      capabilities: { custom_registers: { enabled: true, register_keys: ['other_custom'] } },
    });
    expect(askCapabilityGateRefusal(unnamed, 'ask', ctx, INTERNAL)).toContain('is not activated');
    // Named but policy off: still refused.
    const off = normalizeGovernance({
      capabilities: { custom_registers: { enabled: false, register_keys: [KEY] } },
    });
    expect(askCapabilityGateRefusal(off, 'ask', ctx, INTERNAL)).toContain('is not activated');
    // Malformed stored policy normalises closed, never open.
    for (const raw of ['yes', { enabled: 'true', register_keys: [KEY] },
      { enabled: true, register_keys: 'all' }, { enabled: true, register_keys: [42, 'Bad Key'] }]) {
      const gov = normalizeGovernance({ capabilities: { custom_registers: raw } });
      expect(askCapabilityGateRefusal(gov, 'ask', ctx, INTERNAL), JSON.stringify(raw))
        .toContain('is not activated');
    }
    // No governance loaded: the policy function itself refuses.
    expect(customRegisterCapabilityRefusal(null, KEY, INTERNAL)).toContain('is not activated');
  });

  it('negative: external and role-less callers refused even when activated', () => {
    const gov = activated();
    for (const roles of [['contractor'], [...INTERNAL, 'vendor'], [], null, undefined]) {
      expect(customRegisterCapabilityRefusal(gov, KEY, roles), JSON.stringify(roles)).not.toBeNull();
      expect(askCapabilityGateRefusal(gov, 'ask', ctx, roles), JSON.stringify(roles)).not.toBeNull();
    }
    // The gov=null pre-check still refuses them at entry.
    expect(askCapabilityGateRefusal(null, 'ask', ctx, ['contractor'])).not.toBeNull();
    expect(askCapabilityGateRefusal(null, 'ask', ctx, [])).not.toBeNull();
    // Connect door never runs under a custom register capability.
    expect(askCapabilityGateRefusal(gov, 'connect-ask', ctx, INTERNAL)).toBeNull();
    expect(askDoorCapability('connect-ask', ctx))
      .toEqual({ layer: 'mobile_connect', capability: 'connect_ask' });
  });

  it('positive: activated + named + internal passes, proposal-only, can_execute=false', () => {
    const gov = activated();
    expect(customRegisterCapabilityRefusal(gov, KEY, INTERNAL)).toBeNull();
    expect(askCapabilityGateRefusal(gov, 'ask', ctx, INTERNAL)).toBeNull();
    expect(askCapabilityGateRefusal(gov, 'ai-ask', ctx, INTERNAL)).toBeNull();
    expect(customRegisterCapabilityEntry(KEY)).toEqual({
      layer: 'registers', capability: `${KEY}_review`, register_key: KEY,
      output: 'proposal', role_scope: 'internal_only', can_execute: false, approval: 'human',
    });
    // Activation does not widen execution or the writing switch.
    const writingOff = normalizeGovernance({
      capabilities: {
        custom_registers: { enabled: true, register_keys: [KEY] },
        switches: { writing: { enabled: false, approval: 'human', can_read: true, can_review: true, can_draft: true, can_execute: true } },
      },
    });
    expect(askCapabilityGateRefusal(writingOff, 'ask', ctx, INTERNAL))
      .toContain('AI capability writing is off');
    expect(writingOff.capabilities.switches.writing.can_execute).toBe(false);
  });

  it('static registers and malformed keys never ride the custom policy', () => {
    expect(customRegisterCapabilityEntry('risks')).toBeNull();
    expect(customRegisterCapabilityEntry('Bad Key')).toBeNull();
    expect(customRegisterCapabilityEntry('')).toBeNull();
    // A static key named in the policy is a validation error, not a widening.
    const gov = normalizeGovernance({
      capabilities: { custom_registers: { enabled: true, register_keys: ['risks', KEY, KEY] } },
    });
    const errs = validateGovernance(gov);
    expect(errs.some((e) => e.includes('already has a static registry entry'))).toBe(true);
    // The static entry still governs risks regardless of the policy.
    expect(askCapabilityGateRefusal(normalizeGovernance(null), 'ask',
      { surface: 'register', filters: { register_key: 'risks' } }, INTERNAL)).toBeNull();
  });

  it('negative: the settings save door admits the policy field, never opens it implicitly', () => {
    // The strict governance schema must name custom_registers, or every
    // governance save (normalizeGovernance always fills the closed default)
    // is refused and no admin could ever activate the policy. Keys stay
    // register_keys only, and a save omitting the policy preserves the
    // stored one instead of wiping or opening it.
    const aiService = readFileSync(
      join(__dirname, '..', 'src', 'ai', 'ai.service.ts'), 'utf8');
    expect(aiService).toContain('custom_registers: z.object({ enabled: z.boolean(),');
    expect(aiService).toContain('register_keys: z.array(z.string().regex(CUSTOM_REGISTER_KEY_PATTERN)).max(200)');
    expect(aiService).toContain('if (body.governance && !customPolicyNamed)');
    // Admitting the field changes nothing by itself: without explicit
    // activation naming this key the gate still refuses, can_execute false.
    const saved = normalizeGovernance({ capabilities: {} });
    expect(saved.capabilities.custom_registers).toEqual({ enabled: false, register_keys: [] });
    expect(askCapabilityGateRefusal(saved, 'ask', ctx, INTERNAL)).toContain('is not activated');
    expect(customRegisterCapabilityEntry(KEY)!.can_execute).toBe(false);
  });
});
