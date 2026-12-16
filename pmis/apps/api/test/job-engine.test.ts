import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JobEngineService } from '../src/jobs/job-engine.service';
import { setContextKey } from '../src/common/session-context';

/** ENG-25: the engine rules without a database (a stub DbService answers the switch, the registry and the lock). */
type State = { engine: boolean; enabled: boolean; lock: boolean; gateFails?: boolean; strict?: boolean };

function make(state: State) {
  const calls: string[] = [];
  const text = (strings: TemplateStringsArray): string => strings.join('?');
  let signedJob: string | null = null;
  const q = (strings: TemplateStringsArray, ...vals: unknown[]): Promise<unknown[]> => {
    const t = text(strings);
    if (t.includes('txid_current')) return Promise.resolve([{ txid: '1' }]);
    if (t.includes('app_begin')) { signedJob = (JSON.parse(String(vals[0])) as { job_name?: string }).job_name ?? null; return Promise.resolve([{ ctx: { user_id: null, admin: false, regions: '' } }]); }
    if (t.includes('job_engine_on()')) {
      calls.push('gate');
      // door rule: the real function refuses a caller that is neither a signed person nor a signed job
      if (state.strict && !signedJob) return Promise.reject(new Error('no signed-in actor'));
      if (state.gateFails) return Promise.reject(new Error('no function'));
      return Promise.resolve([{ eng: state.engine, en: state.enabled }]);
    }
    if (t.includes('pg_try_advisory_xact_lock')) { calls.push('lock'); return Promise.resolve([{ ok: state.lock }]); }
    if (t.includes('job_run_start')) { calls.push('run_start'); return Promise.resolve([{ id: 'run-1' }]); }
    return Promise.resolve([]);
  };
  const client = {
    $queryRaw: q,
    $executeRaw: (strings: TemplateStringsArray) => { calls.push(text(strings).includes('job_run_finish') ? 'run_finish' : 'exec'); return Promise.resolve(1); },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({ $queryRaw: q }),
  };
  const engine = new JobEngineService({ client } as never);
  return { engine, calls };
}

describe('JobEngineService', () => {
  beforeEach(() => { vi.useFakeTimers(); setContextKey(Buffer.alloc(32, 7)); });
  afterEach(() => { vi.useRealTimers(); });

  it('OFF: runs the handler as before, with no lock and no run row', async () => {
    const { engine, calls } = make({ engine: false, enabled: true, lock: true });
    const fn = vi.fn(async () => 3);
    expect(await engine.dispatch('mail_queue', fn)).toBe(3);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['gate']);
  });

  it('the switch is read inside a signed job context, so the legacy fallback is not hit (door rule)', async () => {
    const { engine, calls } = make({ engine: true, enabled: true, lock: true, strict: true });
    const fn = vi.fn(async () => 1);
    await engine.dispatch('mail_queue', fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['gate', 'lock', 'run_start', 'run_finish']);
  });

  it('an unreadable switch counts as OFF', async () => {
    const { engine } = make({ engine: true, enabled: true, lock: true, gateFails: true });
    const fn = vi.fn(async () => 1);
    await engine.dispatch('mail_queue', fn);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('ON: takes the lock, writes the run row and runs the handler', async () => {
    const { engine, calls } = make({ engine: true, enabled: true, lock: true });
    const fn = vi.fn(async () => 5);
    await engine.dispatch('mail_queue', fn);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(['gate', 'lock', 'run_start', 'run_finish']);
  });

  it('ON with the registry switch off: skips the tick', async () => {
    const { engine, calls } = make({ engine: true, enabled: false, lock: true });
    const fn = vi.fn();
    await engine.dispatch('mail_queue', fn);
    expect(fn).not.toHaveBeenCalled();
    expect(calls).toEqual(['gate']);
  });

  it('ON with the lock held elsewhere: skips the tick', async () => {
    const { engine } = make({ engine: true, enabled: true, lock: false });
    const fn = vi.fn();
    await engine.dispatch('mail_queue', fn);
    expect(fn).not.toHaveBeenCalled();
  });

  it('perInstance takes no lock; ownRun writes no extra run row', async () => {
    const a = make({ engine: true, enabled: true, lock: false });
    const fa = vi.fn(async () => 1);
    await a.engine.dispatch('ops_limits', fa, { perInstance: true });
    expect(fa).toHaveBeenCalledTimes(1);
    expect(a.calls).toEqual(['gate', 'run_start', 'run_finish']);
    const b = make({ engine: true, enabled: true, lock: true });
    await b.engine.dispatch('log_purge', async () => 1, { ownRun: true });
    expect(b.calls).toEqual(['gate', 'lock']);
  });

  it('ON: a failing handler is recorded and never thrown', async () => {
    const { engine, calls } = make({ engine: true, enabled: true, lock: true });
    await expect(engine.dispatch('mail_queue', async () => { throw new Error('boom'); })).resolves.toBeUndefined();
    expect(calls).toContain('run_finish');
  });

  it('every(): fires on its cadence and after its start-up delay; destroy stops it', async () => {
    const { engine } = make({ engine: false, enabled: true, lock: true });
    const fn = vi.fn(async () => 0);
    engine.every({ code: 'backup_check', everyMs: 1000, startDelayMs: 300 }, fn);
    expect(engine.registered()).toEqual(['backup_check']);
    await vi.advanceTimersByTimeAsync(350);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(2);
    engine.onModuleDestroy();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('chain(): runs at the instant next() gives, then arms the next one', async () => {
    const { engine } = make({ engine: false, enabled: true, lock: true });
    const fn = vi.fn(async () => 0);
    let n = 0;
    await engine.chain({ code: 'jobs_daily', next: () => new Date(Date.now() + 2000 * ++n) }, fn);
    await vi.advanceTimersByTimeAsync(2100);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4100);
    expect(fn).toHaveBeenCalledTimes(2);
    engine.onModuleDestroy();
  });

  it('rearm(): an admin hour change drops the old timer and reads next() again (2772)', async () => {
    const { engine } = make({ engine: false, enabled: true, lock: true });
    const fn = vi.fn(async () => 0);
    let at = 60_000;
    await engine.chain({ code: 'jobs_daily', next: () => new Date(Date.now() + at) }, fn);
    at = 3_000;
    engine.rearm('jobs_daily');
    await vi.advanceTimersByTimeAsync(3_500);
    expect(fn).toHaveBeenCalledTimes(1);
    engine.onModuleDestroy();
  });
});
