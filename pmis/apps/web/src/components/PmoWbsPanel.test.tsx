import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { PmoWbsPanel } from './PmoWbsPanel';

const saveNode = vi.fn();
const hideNode = vi.fn();
const saveDep = vi.fn();
const hideDep = vi.fn();
const sim = vi.fn();
const lvl = vi.fn();
let enabled = true;
let canWrite = true;

const treeData = {
  site_id: 's1', site_code: 'TRP-1', region_id: 1,
  baseline_version: { id: 'b1', version: 1, label: 'v1', status: 'approved' },
  nodes: [
    { id: 'n1', parent_id: null, level: 1, code: 'A', name: 'Root', name_ar: null, milestone_code: 'MS1', baseline_date: '2099-01-05', planned_start: '2099-01-05', planned_finish: '2099-01-18', duration_days: 10, effort_days: 20, skill_code: 'carpentry', status: 'planned', actual_start: null, actual_finish: null, version: 1 },
    { id: 'n2', parent_id: 'n1', level: 2, code: 'A.1', name: 'Child', name_ar: null, milestone_code: 'MS2', baseline_date: '2099-01-19', planned_start: '2099-01-19', planned_finish: '2099-01-22', duration_days: 5, effort_days: 10, skill_code: null, status: 'planned', actual_start: null, actual_finish: null, version: 1 },
  ],
  dependencies: [{ id: 'd1', from_node_id: 'n1', to_node_id: 'n2', kind: 'FS', lag_days: 0, version: 1 }],
  can_write: canWrite,
};
const cpmData = {
  as_of: '2026-12-11', finish: '2099-01-22', baseline_finish: '2099-01-19', variance_days: 3,
  baseline_version: { id: 'b1', version: 1, label: 'v1', status: 'approved' },
  nodes: [
    { id: 'n1', code: 'A', level: 1, status: 'planned', done: false, es: '2099-01-05', ef: '2099-01-18', ls: '2099-01-05', lf: '2099-01-18', float_days: 0, state: 'critical', baseline_date: '2099-01-05', duration_days: 10, effort_days: 20, skill_code: 'carpentry' },
    { id: 'n2', code: 'A.1', level: 2, status: 'planned', done: false, es: '2099-01-19', ef: '2099-01-22', ls: '2099-01-19', lf: '2099-01-22', float_days: 0, state: 'critical', baseline_date: '2099-01-19', duration_days: 5, effort_days: 10, skill_code: null },
  ],
  critical_path: ['A', 'A.1'],
};
const simResult = {
  as_of: '2026-12-11',
  source: { kind: 'baseline', baseline_version_id: 'b1', baseline_version: 1, label: 'v1', scenario_id: null },
  adjustments: 1,
  totals: { nodes: 2, affected: 2, later: 2, earlier: 0, unchanged: 0, cur_finish: '2099-01-22', sim_finish: '2099-01-29', delta_days: 7, vs_base_days: 10 },
  nodes: [
    { id: 'n1', code: 'A', cur_start: '2099-01-05', cur_finish: '2099-01-18', sim_start: '2099-01-12', sim_finish: '2099-01-25', delta_days: 7, critical: true },
    { id: 'n2', code: 'A.1', cur_start: '2099-01-19', cur_finish: '2099-01-22', sim_start: '2099-01-26', sim_finish: '2099-01-29', delta_days: 7, critical: true },
  ],
  critical_path: ['A', 'A.1'],
  critical_path_cur: ['A', 'A.1'],
};
const levelResult = {
  site_id: 's1', site_code: 'TRP-1', region_id: 1, as_of: '2026-12-11', horizon_weeks: 2,
  weeks: ['2026-12-07', '2026-12-14'],
  skills: [{ skill: 'carpentry', name_en: 'Carpentry', capacity_days: 10, cells: [{ week: '2026-12-07', demand_days: 20, status: 'over' }, { week: '2026-12-14', demand_days: 0, status: 'none' }] }],
  nodes: [{ id: 'n1', code: 'A', skill: 'carpentry', week: 0, days: 20, planned_finish: '2099-01-18' }],
  unestimated: [{ week: '2026-12-07', count: 0 }, { week: '2026-12-14', count: 0 }],
  levelling_enabled: true, max_moves: 20,
  baseline_version: { id: 'b1', version: 1, label: 'v1', status: 'approved' },
  finish: '2099-01-22',
  moves: [{ node_id: 'n1', site_id: 's1', site_code: 'TRP-1', code: 'A', skill: 'carpentry', from_week: 0, to_week: 1, days: 20 }],
  levelled: true,
};

vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ pmo_wbs: { enabled } }) }));
vi.mock('@/api/sites', () => ({
  useSites: () => ({ data: { pages: [{ items: [{ id: 's1', site_code: 'TRP-1' }] }] } }),
}));
vi.mock('@/api/pmoWbs', () => ({
  usePmoWbsTree: () => ({ isLoading: false, isError: false, refetch: vi.fn(), data: { ...treeData, can_write: canWrite } }),
  usePmoWbsCpm: () => ({ data: cpmData }),
  useSavePmoWbsNode: () => ({ mutate: saveNode, isPending: false, isError: false, error: null }),
  useHidePmoWbsNode: () => ({ mutate: hideNode, isPending: false, isError: false, error: null }),
  useSavePmoWbsDependency: () => ({ mutate: saveDep, isPending: false, isError: false, error: null }),
  useHidePmoWbsDependency: () => ({ mutate: hideDep, isPending: false, isError: false, error: null }),
  usePmoWbsSimulate: () => ({ mutate: (b: unknown, o?: { onSuccess?: (r: unknown) => void }) => { sim(b); o?.onSuccess?.(simResult); }, isPending: false, isError: false, error: null }),
  usePmoWbsLevel: () => ({ mutate: (b: unknown, o?: { onSuccess?: (r: unknown) => void }) => { lvl(b); o?.onSuccess?.(levelResult); }, isPending: false, isError: false, error: null }),
}));

const pickSite = () => {
  fireEvent.change(screen.getByTestId('pmo-wbs-site-q'), { target: { value: 'TRP' } });
  fireEvent.change(screen.getByTestId('pmo-wbs-site'), { target: { value: 's1' } });
};

describe('PmoWbsPanel (PMO-06)', () => {
  beforeEach(() => { saveNode.mockReset(); hideNode.mockReset(); saveDep.mockReset(); hideDep.mockReset(); sim.mockReset(); lvl.mockReset(); enabled = true; canWrite = true; });
  it('renders nothing while the switch is off', () => {
    enabled = false;
    const { container } = render(<PmoWbsPanel region="" />);
    expect(container.firstChild).toBeNull();
  });
  it('picks a site, shows the tree and the critical path, and adds a node', () => {
    render(<PmoWbsPanel region="" />);
    pickSite();
    expect(screen.getByTestId('pmo-wbs-node-A.1').textContent).toContain('Child');
    expect(screen.getByTestId('pmo-wbs-finish').textContent).toBe('2099-01-22');
    expect(screen.getByTestId('pmo-wbs-variance').textContent).toBe('+3');
    expect(screen.getByTestId('pmo-wbs-critical').textContent).toContain('A');
    fireEvent.change(screen.getByTestId('pmo-wbs-code'), { target: { value: 'B' } });
    fireEvent.change(screen.getByTestId('pmo-wbs-name'), { target: { value: 'New work' } });
    fireEvent.change(screen.getByTestId('pmo-wbs-duration'), { target: { value: '3' } });
    fireEvent.click(screen.getByTestId('pmo-wbs-save'));
    expect(saveNode.mock.calls[0]?.[0]).toEqual({ body: expect.objectContaining({ code: 'B', name: 'New work', duration_days: 3, parent_id: null }) });
  });
  it('adds a dependency and rejects an out-of-range lag before calling the server', () => {
    render(<PmoWbsPanel region="" />);
    pickSite();
    fireEvent.change(screen.getByTestId('pmo-wbs-dep-from'), { target: { value: 'n1' } });
    fireEvent.change(screen.getByTestId('pmo-wbs-dep-to'), { target: { value: 'n2' } });
    fireEvent.change(screen.getByTestId('pmo-wbs-dep-lag'), { target: { value: '400' } });
    fireEvent.click(screen.getByTestId('pmo-wbs-dep-add'));
    expect(saveDep).not.toHaveBeenCalled();
    expect(screen.getByTestId('pmo-wbs-form-error').textContent).toBeTruthy();
    fireEvent.change(screen.getByTestId('pmo-wbs-dep-lag'), { target: { value: '2' } });
    fireEvent.click(screen.getByTestId('pmo-wbs-dep-add'));
    expect(saveDep.mock.calls[0]?.[0]).toEqual({ from_node_id: 'n1', to_node_id: 'n2', kind: 'FS', lag_days: 2 });
  });
  it('adds a supply delay, simulates and shows the effect on the finish', () => {
    render(<PmoWbsPanel region="" />);
    pickSite();
    expect((screen.getByTestId('pmo-wbs-run') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('pmo-wbs-add'));
    expect(screen.getByTestId('pmo-wbs-adj-0').textContent).toContain('5');
    fireEvent.click(screen.getByTestId('pmo-wbs-run'));
    expect(sim.mock.calls[0]?.[0]).toEqual({ adjustments: [{ kind: 'supply_delay', days: 5 }] });
    expect(screen.getByTestId('pmo-wbs-sim-finish').textContent).toBe('2099-01-29');
    expect(screen.getByTestId('pmo-wbs-sim-delta').textContent).toContain('+7');
    expect(screen.getByTestId('pmo-wbs-sim-affected').textContent).toContain('2 / 2');
  });
  it('runs the level preview and shows the suggested moves', () => {
    render(<PmoWbsPanel region="" />);
    pickSite();
    fireEvent.click(screen.getByTestId('pmo-wbs-level-run'));
    expect(lvl.mock.calls[0]?.[0]).toEqual({});
    expect(screen.getByTestId('pmo-wbs-moves').textContent).toContain('A');
    expect(screen.getByTestId('pmo-wbs-skill-carpentry').textContent).toContain('2026-12-07');
  });
  it('hides the save and hide controls for a reader', () => {
    canWrite = false;
    render(<PmoWbsPanel region="" />);
    pickSite();
    expect(screen.queryByTestId('pmo-wbs-save')).toBeNull();
    expect(screen.queryByTestId('pmo-wbs-hide-A')).toBeNull();
    expect(screen.getByTestId('pmo-wbs-node-A')).toBeTruthy();
  });
});
