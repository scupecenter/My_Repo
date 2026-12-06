import { describe, expect, it } from 'vitest';
import { bestRound } from './perf-rounds';

const run = async (times: number[], budget = 2000, rounds = 3) => {
  let calls = 0;
  let pauses = 0;
  const res = await bestRound(async (n) => { calls++; return { ms: times[n - 1]!, body: `body of round ${n}` }; },
    { budget, rounds, pause: async () => { pauses++; } });
  return { res, calls, pauses };
};

describe('best of rounds (dashboard-perf)', () => {
  it('a persistent over-budget result is measured in every allowed round, then stays over the budget (the test fails)', async () => {
    const { res, calls, pauses } = await run([2400, 2300, 2500]);
    expect(calls).toBe(3);
    expect(pauses).toBe(2);
    expect(res.rounds).toBe(3);
    expect(res.ms).toBe(2300);
    expect(res.ms).not.toBeLessThan(2000);
  });

  it('the retries are bounded by the number of rounds, whatever the times', async () => {
    const { calls } = await run([9000, 9000, 9000, 9000, 9000], 2000, 2);
    expect(calls).toBe(2);
  });

  it('a result within the budget in the first round is not measured again', async () => {
    const { res, calls, pauses } = await run([900, 5000, 5000]);
    expect(calls).toBe(1);
    expect(pauses).toBe(0);
    expect(res.ms).toBe(900);
  });

  it('one slow moment: the second round within the budget counts', async () => {
    const { res, calls } = await run([2261, 1400, 5000]);
    expect(calls).toBe(2);
    expect(res.ms).toBe(1400);
  });

  it('the body and the time belong to the same, best round', async () => {
    const { res } = await run([2600, 2100, 2800]);
    expect(res.ms).toBe(2100);
    expect(res.body).toBe('body of round 2');
  });

  it('a budget of exactly the time is over the budget (strictly less passes)', async () => {
    const { calls } = await run([2000, 2000, 2000]);
    expect(calls).toBe(3);
  });
});
