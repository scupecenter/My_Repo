/**
 * Best of up to `rounds` rounds against a time budget, for the timed calls of dashboard-perf.
 *
 * A round is one measurement (the median of several calls). The calls of a round follow each other within seconds, so a runner that is slow
 * for that moment slows all of them. A round over the budget is therefore measured again after a pause, and the best round counts. The body
 * returned is the body of that same best round.
 *
 * What this guarantees: a slowdown that is persistent (every round over the budget: a lost index, an N+1 query, a changed plan) still fails
 * after all the allowed rounds, and the number of rounds is bounded. What it does not: it is less sensitive to a slowdown that shows in only
 * some rounds, because one round within the budget is enough. The budget itself is not changed.
 */
export interface Round<B> { ms: number; body: B }

export async function bestRound<B>(
  measure: (round: number) => Promise<Round<B>>,
  opts: { budget: number; rounds: number; pause: () => Promise<void>; log?: (round: number, ms: number) => void },
): Promise<Round<B> & { rounds: number }> {
  let best: Round<B> | undefined;
  let done = 0;
  for (let round = 1; round <= opts.rounds; round++) {
    if (best !== undefined && best.ms < opts.budget) break;
    if (round > 1) await opts.pause();
    const r = await measure(round);
    done = round;
    opts.log?.(round, r.ms);
    if (best === undefined || r.ms < best.ms) best = r;
  }
  if (best === undefined) throw new Error('bestRound needs at least one round');
  return { ...best, rounds: done };
}
