import { describe, expect, it } from 'vitest';
import { fetchSiteHealthInputs, siteHealthContexts } from '../src/common/site-health';

/**
 * The site-health contexts are off by default (migration 4918 seeds no site_* context enabled).
 * While they are off, the timing and snag queries of fetchSiteHealthInputs would only be discarded,
 * so they must not run: on 1000 sites that discarded work pushed GET /dashboard over its 2 s budget
 * (nightly isolated run 2026-12-13: 5215/2586/5605 ms in the full run, 3909/2008 ms isolated).
 */
const off = [
  { code: 'site_tasks_late_pct', enabled: false, green: 5, amber: 10, direction: 'lower' },
  { code: 'site_open_snags', enabled: false, green: 0, amber: 3, direction: 'lower' },
  { code: 'site_docs_missing_pct', enabled: false, green: 2, amber: 5, direction: 'lower' },
  { code: 'site_sla_breach_pct', enabled: false, green: 5, amber: 10, direction: 'lower' },
];
const on = off.map((c) => (c.code === 'site_open_snags' ? { ...c, enabled: true } : c));
const open = [{ id: '00000000-0000-0000-0000-000000000001', col: 'MS1' }];

function fakeTx(resolved: unknown) {
  let queries = 0;
  return {
    get queries() { return queries; },
    tx: {
      $queryRaw: async () => {
        queries++;
        return queries === 1 && resolved !== undefined ? [{ j: resolved }] : [];
      },
    },
  };
}

describe('site health inputs (dashboard-perf)', () => {
  it('every context off is health off; one enabled context is health on', () => {
    expect(siteHealthContexts(off).healthOn).toBe(false);
    expect(siteHealthContexts(on).healthOn).toBe(true);
    expect(siteHealthContexts(undefined).healthOn).toBe(false);
    expect(siteHealthContexts(null).healthOn).toBe(false);
  });

  it('while off, the snag query does not run; the timing query still feeds the sites board', async () => {
    const f = fakeTx(off);
    const sh = await fetchSiteHealthInputs(f.tx as never, open);
    expect(f.queries).toBe(2); // contexts + timing, no snags
    expect(sh.healthOn).toBe(false);
    expect(sh.snagsOf.size).toBe(0);
  });

  it('healthOnly while off: only the contexts are read, the timing query does not run', async () => {
    const f = fakeTx(off);
    const sh = await fetchSiteHealthInputs(f.tx as never, open, undefined, { healthOnly: true });
    expect(f.queries).toBe(1);
    expect(sh.healthOn).toBe(false);
    expect(sh.tm.size).toBe(0);
  });

  it('with the resolved contexts already in hand, healthOnly and off, no query runs at all', async () => {
    const f = fakeTx(undefined);
    const sh = await fetchSiteHealthInputs(f.tx as never, open, off, { healthOnly: true });
    expect(f.queries).toBe(0);
    expect(sh.healthOn).toBe(false);
  });

  it('while on, the timing and snag queries run as before', async () => {
    const f = fakeTx(on);
    const sh = await fetchSiteHealthInputs(f.tx as never, open);
    expect(f.queries).toBe(3);
    expect(sh.healthOn).toBe(true);
    expect(sh.ctxSnags).toEqual({ green: 0, amber: 3, direction: 'lower' });
  });
});
