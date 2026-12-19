import { describe, expect, it } from 'vitest';
import {
  ASK_DOORS, askAuditContext, assertAskEnabled, assertDailyCap, assertQuestionWithinCap, resolveAskCaps,
} from '../src/ask/ask-contract';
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
