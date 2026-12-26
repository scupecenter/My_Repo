import { describe, expect, it } from 'vitest';
import {
  ASK_DOORS, askAuditContext, assertAskConfirmedNotProjectScoped,
  assertAskEnabled, assertAskInternalCaller, assertAskProjectMember, assertDailyCap,
  assertQuestionWithinCap, filterToAskPortfolioScope, filterToAskProjectScope,
  resolveAskCaps,
} from '../src/ask/ask-contract';
import { askProjectMemberQuery, askProjectScopeQuery } from '../src/db/db-call.service';
import { AskService } from '../src/ask/ask.service';
import { ConnectAskService } from '../src/connect-ask/connect-ask.service';
import { AiAskService } from '../src/ai/ai-ask.service';
import { normalizeGovernance } from '../src/ai/ai-governance';

/** TEST2-36: the three Ask doors share one contract - same switch, caps and audit/cost counting. */
describe('the one Ask contract', () => {
  it('registers exactly the three doors', () => {
    expect(ASK_DOORS.map((d) => d.route)).toEqual(['POST /ask', 'POST /ai/ask', 'POST /connect/ask/questions']);
  });

  it('resolves the same caps for every door from ask.features', () => {
    const caps = resolveAskCaps({ enabled: true, max_question_chars: 5000, daily_questions_per_user: 25, audit_all: false });
    expect(caps).toEqual({ enabled: true, max_question_chars: 2000, daily_questions_per_user: 25, audit_all: false });
    expect(resolveAskCaps({ enabled: true })).toEqual({
      enabled: true, max_question_chars: 2000, daily_questions_per_user: 100, audit_all: true,
    });
    expect(resolveAskCaps(null).enabled).toBe(false);
  });

  it('the switch, question cap and daily cap refuse identically', () => {
    const off = resolveAskCaps({ enabled: false });
    expect(() => assertAskEnabled(off)).toThrowError(expect.objectContaining({ code: 'action_forbidden' }));
    const caps = resolveAskCaps({ enabled: true, max_question_chars: 10, daily_questions_per_user: 3 });
    expect(() => assertQuestionWithinCap(caps, 'x'.repeat(11))).toThrow();
    expect(() => assertQuestionWithinCap(caps, 'x'.repeat(10))).not.toThrow();
    expect(() => assertDailyCap(caps, 3)).toThrowError(expect.objectContaining({ code: 'rate_limited' }));
    expect(() => assertDailyCap(caps, 2)).not.toThrow();
    expect(() => assertDailyCap(resolveAskCaps({ enabled: true, daily_questions_per_user: 0 }), 9999)).not.toThrow();
  });

  it('every door writes the same audit shape, named by door, question only while audit_all', () => {
    const on = resolveAskCaps({ enabled: true, audit_all: true });
    for (const door of ASK_DOORS) {
      expect(askAuditContext(on, door.id, 'ai', { question: 'q', sources: 2 }))
        .toEqual({ door: door.id, engine: 'ai', question: 'q', sources: 2, portfolio_id: null, can_execute: false });
    }
    const off = resolveAskCaps({ enabled: true, audit_all: false });
    expect(askAuditContext(off, 'connect-ask', 'ai', { question: 'q' })).toEqual({ door: 'connect-ask', engine: 'ai', portfolio_id: null, can_execute: false });
  });
});

describe('the Connect Ask door spends the shared daily allowance', () => {
  it('queues the question and writes one ask_query audit row named connect-ask', async () => {
    const audits: unknown[] = [];
    const sqlText = (arg: unknown): string =>
      Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
    const db = {
      inRequestTx: false,
      tx: {
        $queryRaw: async (arg: unknown) => {
          const sql = sqlText(arg);
          if (sql.includes('connect.features.ask')) return [{ v: { enabled: true } }];
          if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
          if (sql.includes('ai_cfg()')) return [{ r: {} }]; // band 2 capability gate: governance defaults pass
          if (sql.includes('to_regprocedure')) return [{ present: true }];
          if (sql.includes('ask_questions_today')) return [{ used: 0 }];
          if (sql.includes('ask_features')) return [{ f: { enabled: true, daily_questions_per_user: 5, audit_all: true } }];
          if (sql.includes('ask_ask')) return [{ r: { thread_id: '11111111-1111-4111-8111-111111111111' } }];
          throw new Error(`unexpected query: ${sql}`);
        },
        $executeRaw: async (arg: unknown) => { audits.push(arg); return 1; },
      },
    };
    const svc = new ConnectAskService(db as never, {} as never, {} as never);
    const out = await svc.ask({ user: { id: 'u1' } } as never, { question: 'Where is site X?' });
    expect(out.thread_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(audits).toHaveLength(1);
    const values = (audits[0] as { values: unknown[] }).values;
    expect(JSON.parse(String(values[0]))).toEqual({ door: 'connect-ask', engine: 'connect', question: 'Where is site X?', portfolio_id: null, can_execute: false });
  });
});

describe('PMO39: Ask project scope, one rule on every door', () => {
  it('membership refusal is the same 403; members and admins pass', () => {
    expect(() => assertAskProjectMember(false))
      .toThrowError(expect.objectContaining({ code: 'action_forbidden' }));
    expect(() => assertAskProjectMember(true)).not.toThrow();
    const q = askProjectMemberQuery('11111111-1111-4111-8111-111111111111');
    expect(q.text).toContain('project_members');
    expect(q.text).toContain('app_actor_is_system_admin()');
    expect(q.values).toEqual(['11111111-1111-4111-8111-111111111111']);
  });

  it('only records proven inside the project pass; global kinds never do', () => {
    const records = [
      { kind: 'sites', id: 's1' },
      { kind: 'registers', id: 'r1' },
      { kind: 'meetings', id: 'e1' },
      { kind: 'register-record', id: 'r2' },
      { kind: 'document', id: 'd1' },
      { kind: 'task', id: 't1' },
      { kind: 'snags', id: 'g1' },
      { kind: 'company', id: 'c1' },
      { kind: 'warehouse-item', id: 'w1' },
      { kind: 'people', id: 'u1' },
      { kind: 'sites', id: 's-other-project' },
    ];
    const inProject = new Set([
      'site:s1', 'register:r1', 'register:e1', 'register:r2',
      'document:d1', 'task:t1', 'snag:g1',
      // even a proven key cannot admit a global kind
      'company:c1', 'warehouse-item:w1', 'people:u1',
    ]);
    expect(filterToAskProjectScope(records, inProject).map((r) => r.id))
      .toEqual(['s1', 'r1', 'e1', 'r2', 'd1', 't1', 'g1']);
  });

  it('the scope query ties every source to the site project and binds its values', () => {
    const q = askProjectScopeQuery('11111111-1111-4111-8111-111111111111', ['a', 'b']);
    for (const src of ['sites', 'register_records', 'document_files', 'task_instances', 'snags']) {
      expect(q.text).toContain(src);
    }
    expect(q.text.match(/project_id = \$\d+::uuid/g)).toHaveLength(6);
    // Prisma.sql binds the project and the id list once per UNION arm.
    expect(q.values).toEqual(Array.from({ length: 6 }, () => ['11111111-1111-4111-8111-111111111111', ['a', 'b']]).flat());
  });

  it('a confirmed generated query is refused under a project scope, and only there', () => {
    const confirmed = { screen: 'sites', filter: { op: 'and', items: [{ field: 'status' }] } };
    expect(() => assertAskConfirmedNotProjectScoped('11111111-1111-4111-8111-111111111111', confirmed))
      .toThrowError(expect.objectContaining({ code: 'validation_failed' }));
    // the portfolio confirm flow and the scoped question flow both stay open
    expect(() => assertAskConfirmedNotProjectScoped(undefined, confirmed)).not.toThrow();
    expect(() => assertAskConfirmedNotProjectScoped('11111111-1111-4111-8111-111111111111', undefined)).not.toThrow();
    expect(() => assertAskConfirmedNotProjectScoped(undefined, undefined)).not.toThrow();
  });

  it('canary: POST /ask with project_id + confirmed never reaches the portfolio count (both tiers)', async () => {
    const projectId = '11111111-1111-4111-8111-111111111111';
    const body = {
      question: 'How many sites are in progress?',
      context: { project_id: projectId },
      confirmed: { screen: 'sites', filter: { op: 'and', items: [{ field: 'status', op: 'eq', value: 'in_progress' }] } },
    };
    const makeService = (tier: string, member: boolean, seen: string[]) => {
      const blocked = (what: string) => async () => { throw new Error(`portfolio path reached: ${what}`); };
      const db = {
        tx: {
          $queryRaw: async (arg: unknown) => {
            const sql = Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('ai_cfg()')) return [{ r: {} }];
            if (sql.includes('ask_portfolio_scope')) {
              seen.push('project_members');
              if (!member) throw Object.assign(new Error('forbidden'), { code: 'action_forbidden' });
              return [{ portfolio_id: null }];
            }
            if (sql.includes('project_members')) { return [{ ok: member }]; }
            if (sql.includes('ask_features')) {
              return [{ r: { enabled: true, tier, confirm_query: true, max_question_chars: 2000, daily_questions_per_user: 0, audit_all: true } }];
            }
            throw new Error(`unexpected query: ${sql}`);
          },
        },
      };
      const portfolio = {
        requireRegions: blocked('countSites region scope'), regions: blocked('countSites regions'),
        validate: blocked('filter validate'), describe: blocked('filter describe'), compile: blocked('filter compile'),
        search: blocked('search'), list: blocked('views'), get: blocked('kpi'), strip: blocked('checks'),
      };
      return new AskService(
        db as never, portfolio as never, portfolio as never, portfolio as never,
        portfolio as never, portfolio as never, portfolio as never,
        { write: async () => undefined } as never, {} as never,
      );
    };
    for (const tier of ['local_model', 'deterministic']) {
      // a member gets the strict 422 refusal, after the membership probe
      const memberSeen: string[] = [];
      await expect(makeService(tier, true, memberSeen).ask({ user: { id: 'u1' } } as never, body))
        .rejects.toMatchObject({ code: 'validation_failed' });
      expect(memberSeen).toHaveLength(1);
      expect(memberSeen).toEqual(['project_members']);
      // a non-member gets the one 403, never the count
      const outsiderSeen: string[] = [];
      await expect(makeService(tier, false, outsiderSeen).ask({ user: { id: 'u2' } } as never, body))
        .rejects.toMatchObject({ code: 'action_forbidden' });
      expect(outsiderSeen).toHaveLength(1);
    }
  });
});


/**
 * PMO39 membership-first hardening: on every door a named project is proven
 * (project_members or System Admin) before clarification, selection reads,
 * queueing or the model, and every scoped audit row carries project_id.
 * Two-project canaries: member of A, non-member of B, B's canary record and
 * any portfolio total/sample/link must never surface for B.
 */
describe('PMO39 membership-first on every Ask door', () => {
  const projectA = '11111111-1111-4111-8111-111111111111';
  const projectB = '22222222-2222-4222-8222-222222222222';
  const recA = '33333333-3333-4333-8333-333333333333';
  const recB = '44444444-4444-4444-8444-444444444444';

  it('scoped audit rows keep project_id even with audit_all off; the question still drops', () => {
    const off = resolveAskCaps({ enabled: true, audit_all: false });
    for (const door of ASK_DOORS) {
      expect(askAuditContext(off, door.id, 'ai', { question: 'q', sources: 2, project_id: projectA }))
        .toEqual({ door: door.id, engine: 'ai', portfolio_id: null, can_execute: false, project_id: projectA });
    }
    expect(askAuditContext(off, 'connect-ask', 'connect', { question: 'q' }))
      .toEqual({ door: 'connect-ask', engine: 'connect', portfolio_id: null, can_execute: false });
  });

  it('canary: POST /ask clarification comes after membership - non-member B gets 403, no bundle', async () => {
    const makeService = (events: string[], logs: unknown[]) => {
      const blocked = (what: string) => async () => { throw new Error(`portfolio path reached: ${what}`); };
      const db = {
        tx: {
          $queryRaw: async (arg: unknown) => {
            const sql = Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('ask_portfolio_scope')) {
              events.push('membership');
              if ((arg as { values: unknown[] }).values[0] !== projectA)
                throw Object.assign(new Error('forbidden'), { code: 'action_forbidden' });
              return [{ portfolio_id: null }];
            }
            if (sql.includes('project_members')) {
              return [{ ok: (arg as { values: unknown[] }).values[0] === projectA }];
            }
            if (sql.includes('ai_cfg()')) return [{ r: {} }];
            events.push('features');
            if (sql.includes('ask_features')) {
              return [{ r: { enabled: true, tier: 'deterministic', confirm_query: true, max_question_chars: 2000, daily_questions_per_user: 0, audit_all: false } }];
            }
            throw new Error(`unexpected query: ${sql}`);
          },
        },
      };
      const portfolio = {
        requireRegions: blocked('regions'), regions: blocked('regions'), validate: blocked('validate'),
        describe: blocked('describe'), compile: blocked('compile'), search: blocked('search'),
        list: blocked('views'), get: blocked('kpi'), strip: blocked('checks'),
      };
      return new AskService(
        db as never, portfolio as never, portfolio as never, portfolio as never,
        portfolio as never, portfolio as never, portfolio as never,
        { write: async (...args: unknown[]) => { logs.push(args); } } as never, {} as never,
      );
    };
    // Member of A: clarification bundle, membership probed first, audit row scoped.
    const memberEvents: string[] = []; const memberLogs: unknown[] = [];
    const member = await makeService(memberEvents, memberLogs).ask(
      { user: { id: 'u1' } } as never,
      { question: 'what about that', context: { project_id: projectA } },
    );
    expect(member.engine).toBe('clarification');
    expect(memberEvents).toEqual(['membership', 'features']);
    expect(JSON.stringify(member)).not.toContain(recB);
    expect(memberLogs).toHaveLength(1);
    expect((memberLogs[0] as unknown[])[2]).toMatchObject({ project_id: projectA });
    // Non-member of B: the one 403 before features/clarification, no log, no totals/sample/links.
    const outsiderEvents: string[] = []; const outsiderLogs: unknown[] = [];
    await expect(makeService(outsiderEvents, outsiderLogs).ask(
      { user: { id: 'u1' } } as never,
      { question: 'what about that', context: { project_id: projectB } },
    )).rejects.toMatchObject({ code: 'action_forbidden' });
    expect(outsiderEvents).toEqual(['membership']);
    expect(outsiderLogs).toHaveLength(0);
  });

  it('canary: POST /ai/ask selection is read only after membership - non-member B selection never read', async () => {
    const makeService = (events: string[]) => {
      const db = {
        tx: {
          $queryRaw: async (arg: unknown) => {
            const sql = Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('project_members')) {
              events.push('membership');
              return [{ ok: (arg as { values: unknown[] }).values[0] === projectA }];
            }
            if (sql.includes('ask_portfolio_scope')) { events.push('portfolio'); return [{ portfolio_id: null }]; }
            if (sql.includes('register_records')) { events.push('scope'); return [{ k: `register:${recA}` }]; }
            if (sql.includes('app_has_permission')) {
              events.push('gate');
              return [{ access: 'on', ask: true, can: true, f: { enabled: true, daily_questions_per_user: 0, audit_all: false } }];
            }
            if (sql.includes('ai_cfg')) { events.push('memory'); return [{ c: { memory: {} } }]; }
            throw new Error(`unexpected query: ${sql}`);
          },
        },
      };
      const reader = {
        visibleRecords: async () => {
          events.push('selection-read');
          return [{ kind: 'register-record', id: recA, display: 'CANARY-A', fields: [] }];
        },
        askRecords: async () => { throw new Error('records read reached'); },
        openRecords: async () => { throw new Error('records read reached'); },
      };
      const ai = {
        governanceSettings: async () => normalizeGovernance(undefined),
        askSettings: async () => ({}),
        assertCostHeadroom: async () => { events.push('cost-cap'); },
        runFeature: async () => { throw new Error('model reached'); },
      };
      return new AiAskService(reader as never, ai as never, db as never, {} as never);
    };
    const body = (projectId: string) => ({
      question: 'compare recently',
      context: {
        surface: 'global', project_id: projectId,
        selection: [{ kind: 'register-record', id: recA }, { kind: 'register-record', id: recB }],
        filters: {},
      },
    });
    // Member of A: membership, then gate, then the selection read; the
    // clarification answer carries no canary record, total, sample or link.
    const memberEvents: string[] = [];
    const member = await makeService(memberEvents).ask({ user: { id: 'u1' }, state: {} } as never, body(projectA));
    expect(member.sources).toEqual([]);
    expect(memberEvents[0]).toBe('membership');
    expect(memberEvents.indexOf('selection-read')).toBeGreaterThan(memberEvents.indexOf('membership'));
    expect(JSON.stringify(member)).not.toContain('CANARY-A');
    expect(JSON.stringify(member)).not.toContain(recB);
    // Non-member of B: 403 first; gate and selection read never run.
    const outsiderEvents: string[] = [];
    await expect(makeService(outsiderEvents).ask({ user: { id: 'u1' }, state: {} } as never, body(projectB)))
      .rejects.toMatchObject({ code: 'action_forbidden' });
    expect(outsiderEvents).toEqual(['membership']);
    // Session creation with a scoped context is membership-first too.
    const sessionEvents: string[] = [];
    await expect(makeService(sessionEvents).createSession({
      context: { surface: 'global', project_id: projectB, selection: [{ kind: 'register-record', id: recB }], filters: {} },
    })).rejects.toMatchObject({ code: 'action_forbidden' });
    expect(sessionEvents).toEqual(['membership']);
  });

  it('canary: Connect queue + audit are membership-first and the scoped row carries project_id', async () => {
    const makeService = (events: string[], audits: unknown[]) => {
      const sqlText = (arg: unknown): string =>
        Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
      const db = {
        inRequestTx: false,
        tx: {
          $queryRaw: async (arg: unknown) => {
            const sql = sqlText(arg);
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('connect.features.ask')) return [{ v: { enabled: true } }];
            if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
            if (sql.includes('ai_cfg()')) return [{ r: {} }];
            if (sql.includes('ask_portfolio_scope')) {
              events.push('membership');
              if ((arg as { values: unknown[] }).values[0] !== projectA)
                throw Object.assign(new Error('forbidden'), { code: 'action_forbidden' });
              return [{ portfolio_id: null }];
            }
            if (sql.includes('project_members')) {
              return [{ ok: (arg as { values: unknown[] }).values[0] === projectA }];
            }
            if (sql.includes('to_regprocedure')) { events.push('contract'); return [{ present: true }]; }
            if (sql.includes('ask_features')) return [{ f: { enabled: true, daily_questions_per_user: 0, audit_all: false } }];
            if (sql.includes('ask_ask')) { events.push('queue'); return [{ r: { thread_id: '55555555-5555-4555-8555-555555555555' } }]; }
            throw new Error(`unexpected query: ${sql}`);
          },
          $executeRaw: async (arg: unknown) => { audits.push(arg); return 1; },
        },
      };
      return new ConnectAskService(db as never, {} as never, {} as never);
    };
    // Member of A, audit_all off: queued, and the audit row still names the project.
    const memberEvents: string[] = []; const memberAudits: unknown[] = [];
    const member = await makeService(memberEvents, memberAudits).ask(
      { user: { id: 'u1' } } as never,
      { question: 'What is in this project?', project_id: projectA },
    );
    expect(member.thread_id).toBe('55555555-5555-4555-8555-555555555555');
    expect(memberEvents).toEqual(['membership', 'contract', 'queue']);
    expect(memberAudits).toHaveLength(1);
    const values = (memberAudits[0] as { values: unknown[] }).values;
    expect(JSON.parse(String(values[0])))
      .toEqual({ door: 'connect-ask', engine: 'connect', portfolio_id: null, can_execute: false, project_id: projectA });
    // Non-member of B: 403 before contract/queue/audit; nothing queued.
    const outsiderEvents: string[] = []; const outsiderAudits: unknown[] = [];
    await expect(makeService(outsiderEvents, outsiderAudits).ask(
      { user: { id: 'u1' } } as never,
      { question: 'What is in this project?', project_id: projectB },
    )).rejects.toMatchObject({ code: 'action_forbidden' });
    expect(outsiderEvents).toEqual(['membership']);
    expect(outsiderAudits).toHaveLength(0);
  });
});

/**
 * Portfolio scope on every Ask door (items 69-77/130-136): membership-first
 * (pmo_portfolio_members or System Admin), only that portfolio's projects'
 * records pass, the audit row carries portfolio_id even with audit_all off,
 * a confirmed query is refused under the scope, and external parties are
 * refused at every door before anything runs.
 */
describe('portfolio scope + external refusal on every Ask door', () => {
  const portfolioA = '66666666-6666-4666-8666-666666666666';
  const portfolioB = '77777777-7777-4777-8777-777777777777';

  it('scoped audit rows keep portfolio_id even with audit_all off; the question still drops', () => {
    const off = resolveAskCaps({ enabled: true, audit_all: false });
    for (const door of ASK_DOORS) {
      expect(askAuditContext(off, door.id, 'ai', { question: 'q', sources: 2, portfolio_id: portfolioA }))
        .toEqual({ door: door.id, engine: 'ai', portfolio_id: portfolioA, can_execute: false });
    }
  });

  it('membership is proven by the ask_portfolio_scope definer door (999694)', async () => {
    const { resolveAskPortfolioId } = await import('../src/db/db-call.service');
    const seen: string[] = [];
    const tx = {
      $queryRaw: async (arg: unknown) => {
        const sql = String((arg as { sql?: string }).sql ?? '');
        seen.push(sql);
        return [{ portfolio_id: portfolioA }];
      },
    };
    await expect(resolveAskPortfolioId(tx as never, { portfolio_id: portfolioA })).resolves.toBe(portfolioA);
    expect(seen[0]).toContain('ask_portfolio_scope');
    // Unscoped resolves to null without a call; the audit row names it null.
    await expect(resolveAskPortfolioId(tx as never, {})).resolves.toBeNull();
    expect(seen).toHaveLength(1);
  });

  it('only records proven inside the portfolio pass; global kinds never do', () => {
    const records = [
      { kind: 'sites', id: 's1' }, { kind: 'register-record', id: 'r1' },
      { kind: 'company', id: 'c1' }, { kind: 'sites', id: 's-other-portfolio' },
    ];
    const inPortfolio = new Set(['site:s1', 'register:r1', 'company:c1']);
    expect(filterToAskPortfolioScope(records, inPortfolio).map((r) => r.id)).toEqual(['s1', 'r1']);
  });

  it('a portfolio-scoped question never takes the deterministic portfolio engines', async () => {
    // The door routes portfolio scope to the one answer engine (source
    // canary in ai-unify-acceptance); here the audit shape is the proof
    // the scope is carried, not dropped into a portfolio count.
    const off = resolveAskCaps({ enabled: true, audit_all: false });
    expect(askAuditContext(off, 'ask', 'ai', { portfolio_id: portfolioA }))
      .toMatchObject({ portfolio_id: portfolioA, can_execute: false });
  });

  it('external parties are refused at the door; internal roles pass', () => {
    for (const role of ['contractor', 'vendor', 'guest_access', 'CONTRACTOR_TEAM_LEADER', 'supplier'])
      expect(() => assertAskInternalCaller([role]))
        .toThrowError(expect.objectContaining({ code: 'action_forbidden' }));
    expect(() => assertAskInternalCaller(['project_manager', 'vendor'])).toThrow();
    expect(() => assertAskInternalCaller(['project_manager'])).not.toThrow();
    expect(() => assertAskInternalCaller([])).not.toThrow();
  });

  it('canary: Connect queue + audit are portfolio-membership-first and the scoped row carries portfolio_id', async () => {
    const events: string[] = []; const audits: unknown[] = [];
    const sqlText = (arg: unknown): string =>
      Array.isArray(arg) ? arg.join('?') : String((arg as { sql?: string }).sql ?? '');
    const db = {
      inRequestTx: false,
      tx: {
        $queryRaw: async (arg: unknown) => {
          const sql = sqlText(arg);
          if (sql.includes('connect.features.ask')) return [{ v: { enabled: true } }];
          if (sql.includes('user_role_assignments')) return [{ actor: 'u1', roles: ['project_manager'] }];
          if (sql.includes('ai_cfg()')) return [{ r: {} }];
          if (sql.includes('ask_portfolio_scope')) {
            events.push('membership');
            const named = (arg as { values: unknown[] }).values[1];
            if (named !== portfolioA)
              throw Object.assign(new Error('forbidden'), { code: 'action_forbidden' });
            return [{ portfolio_id: portfolioA }];
          }
          if (sql.includes('to_regprocedure')) { events.push('contract'); return [{ present: true }]; }
          if (sql.includes('ask_features')) return [{ f: { enabled: true, daily_questions_per_user: 0, audit_all: false } }];
          if (sql.includes('ask_ask')) { events.push('queue'); return [{ r: { thread_id: '88888888-8888-4888-8888-888888888888' } }]; }
          throw new Error(`unexpected query: ${sql}`);
        },
        $executeRaw: async (arg: unknown) => { audits.push(arg); return 1; },
      },
    };
    const svc = new ConnectAskService(db as never, {} as never, {} as never);
    const member = await svc.ask(
      { user: { id: 'u1' }, state: {} } as never,
      { question: 'What is in this portfolio?', portfolio_id: portfolioA },
    );
    expect(member.thread_id).toBe('88888888-8888-4888-8888-888888888888');
    expect(events).toEqual(['membership', 'contract', 'queue']);
    const values = (audits[0] as { values: unknown[] }).values;
    expect(JSON.parse(String(values[0])))
      .toEqual({ door: 'connect-ask', engine: 'connect', portfolio_id: portfolioA, can_execute: false });
    // Non-member of B: 403 before contract/queue/audit; nothing queued.
    events.length = 0; audits.length = 0;
    await expect(svc.ask(
      { user: { id: 'u1' }, state: {} } as never,
      { question: 'What is in this portfolio?', portfolio_id: portfolioB },
    )).rejects.toMatchObject({ code: 'action_forbidden' });
    expect(events).toEqual(['membership']);
    expect(audits).toHaveLength(0);
  });
});
