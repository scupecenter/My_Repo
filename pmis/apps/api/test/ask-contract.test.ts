import { describe, expect, it } from 'vitest';
import {
  ASK_DOORS, askAuditContext, assertAskEnabled, assertDailyCap, assertQuestionWithinCap, resolveAskCaps,
} from '../src/ask/ask-contract';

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
