import { describe, expect, it, vi } from 'vitest';
import { DashboardFlowService, flowSettingsSchema } from '../src/dashboard/dashboard-flow.service';

vi.mock('../src/dashboard/dashboard.service', () => ({ dashboardParams: (q: Record<string, unknown>) => ({ view: q.view, region_id: q.region_id ? Number(q.region_id) : undefined, ref_date: q.ref_date }), DashboardService: class {} }));
function setup() {
  const config = { enabled: true, weeks: 12, task_series: true, version: 0 };
  const raw = vi.fn().mockResolvedValueOnce([{ j: config }]).mockResolvedValueOnce([{ j: { throughput: [], cycle: [], lead: { n: 0, excluded: 0, mean_wd: null, median_wd: null } } }]);
  const access = { requireRegions: vi.fn(), requireDashboardTab: vi.fn(), requireModuleView: vi.fn(), requireAdmin: vi.fn() };
  const dash = { excludeOverrides: vi.fn().mockResolvedValue(true), withSiteSet: vi.fn((_q, fn) => fn()) };
  const svc = new DashboardFlowService({ tx: { $queryRaw: raw } } as any, access as any, dash as any);
  return { svc, raw, access, dash, config };
}

describe('DB-M Flow adapter', () => {
  it('uses the existing region, tab, filter-tree and override helpers before metrics', async () => {
    const x = setup(); const q = { view: 'TE', region_id: '2', filter: '{}' };
    const r = await x.svc.get({} as any, q);
    expect(x.access.requireRegions).toHaveBeenCalledWith('dashboard', 'view');
    expect(x.access.requireDashboardTab).toHaveBeenCalledWith('TE');
    expect(x.dash.withSiteSet).toHaveBeenCalledWith(q, expect.any(Function));
    expect(x.dash.excludeOverrides).toHaveBeenCalled();
    expect(r.enabled).toBe(true);
  });
  it('does not query metrics when the config disables the tab', async () => {
    const x = setup(); x.raw.mockReset().mockResolvedValue([{ j: { ...x.config, enabled: false } }]);
    expect((await x.svc.get({} as any, {})).enabled).toBe(false);
    expect(x.raw).toHaveBeenCalledTimes(1);
    expect(x.dash.withSiteSet).not.toHaveBeenCalled();
  });
  it('does not query any facts after the existing access helper rejects', async () => {
    const x = setup(); x.access.requireRegions.mockRejectedValue(new Error('denied'));
    await expect(x.svc.get({} as any, {})).rejects.toThrow('denied');
    expect(x.raw).not.toHaveBeenCalled();
  });
  it('validates the closed Settings schema and week bounds', () => {
    const valid = { enabled: true, weeks: 12, task_series: true, reason: 'test change' };
    expect(flowSettingsSchema.safeParse(valid).success).toBe(true);
    for (const weeks of [0, 1, 27, 2.5]) expect(flowSettingsSchema.safeParse({ ...valid, weeks }).success).toBe(false);
    expect(flowSettingsSchema.safeParse({ ...valid, extra: true }).success).toBe(false);
  });
});
