import { describe, expect, it } from 'vitest';
import {
  ASK_DOORS, askAuditContext, askProjectMemberQuery, askProjectScopeQuery, assertAskConfirmedNotProjectScoped,
  assertAskEnabled, assertAskProjectMember, assertDailyCap, assertQuestionWithinCap, filterToAskProjectScope,
  resolveAskCaps,
} from '../src/ask/ask-contract';
import { AskService } from '../src/ask/ask.service';
import { ConnectAskService } from '../src/connect-ask/connect-ask.service';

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
        .toEqual({ door: door.id, engine: 'ai', question: 'q', sources: 2 });
    }
    const off = resolveAskCaps({ enabled: true, audit_all: false });
    expect(askAuditContext(off, 'connect-ask', 'ai', { question: 'q' })).toEqual({ door: 'connect-ask', engine: 'ai' });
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
          if (sql.includes('to_regprocedure')) return [{ present: true }];
          if (sql.includes('ask_questions_today')) return [{ used: 0 }];
          if (sql.includes('ask_features')) return [{ f: { enabled: true, daily_questions_per_user: 5, audit_all: true } }];
          if (sql.includes('ask_ask')) return [{ r: { thread_id: '11111111-1111-4111-8111-111111111111' } }];
          throw new Error(`unexpected query: ${sql}`);
        },
        $executeRaw: async (arg: unknown) => { audits.push(arg); return 1; },
      },
    };
    const svc = new ConnectAskService(db as never, {} as never);
    const out = await svc.ask({ user: { id: 'u1' } } as never, { question: 'Where is site X?' });
    expect(out.thread_id).toBe('11111111-1111-4111-8111-111111111111');
    expect(audits).toHaveLength(1);
    const values = (audits[0] as { values: unknown[] }).values;
    expect(JSON.parse(String(values[0]))).toEqual({ door: 'connect-ask', engine: 'connect', question: 'Where is site X?' });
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
    expect(q.text.match(/project_id = \$1::uuid/g)).toHaveLength(6);
    expect(q.values).toEqual(['11111111-1111-4111-8111-111111111111', ['a', 'b']]);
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
            if (sql.includes('ask_features')) {
              return [{ r: { enabled: true, tier, confirm_query: true, max_question_chars: 2000, daily_questions_per_user: 0, audit_all: true } }];
            }
            throw new Error(`unexpected query: ${sql}`);
          },
          $queryRawUnsafe: async (text: string) => { seen.push(text); return [{ ok: member }]; },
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
        { write: async () => undefined } as never,
      );
    };
    for (const tier of ['local_model', 'deterministic']) {
      // a member gets the strict 422 refusal, after the membership probe
      const memberSeen: string[] = [];
      await expect(makeService(tier, true, memberSeen).ask({ user: { id: 'u1' } } as never, body))
        .rejects.toMatchObject({ code: 'validation_failed' });
      expect(memberSeen).toHaveLength(1);
      expect(memberSeen[0]).toContain('project_members');
      // a non-member gets the one 403, never the count
      const outsiderSeen: string[] = [];
      await expect(makeService(tier, false, outsiderSeen).ask({ user: { id: 'u2' } } as never, body))
        .rejects.toMatchObject({ code: 'action_forbidden' });
      expect(outsiderSeen).toHaveLength(1);
    }
  });
});
