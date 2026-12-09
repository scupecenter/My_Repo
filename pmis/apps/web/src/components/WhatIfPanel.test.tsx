import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { WhatIfPanel } from './WhatIfPanel';

const run = vi.fn();
const save = vi.fn();
const hide = vi.fn();
let enabled = true;
let canWrite = true;
let runResult: unknown;
vi.mock('@/api/uiFeatures', () => ({ useUiFeatures: () => ({ what_if: { enabled } }) }));
vi.mock('@/api/sites', () => ({
  useRegions: () => ({ data: [{ id: 1, name_en: 'West', name_ar: null }] }),
  useStageCodes: () => ({ data: ['MS1', 'MS2'] }),
  useSites: () => ({ data: { pages: [{ items: [{ id: 's1', site_code: 'TRP-1' }] }] } }),
}));
vi.mock('@/api/x', () => ({
  usePlanFreezes: () => ({ data: { items: [{ id: 'f1', label: 'Q1 plan', note: null, site_count: 2, row_count: 4, frozen_at: '2026-11-01T00:00:00Z' }], can_freeze: true } }),
  useWhatIfScenarios: () => ({ isLoading: false, isError: false, refetch: vi.fn(), data: { can_write: canWrite, items: [{ id: 'sc1', name: 'Late cable', note: null, freeze_id: null, freeze_label: null, region_id: null, version: 2, adjustments: 1, summary: { delta_days: 14 }, created_by_name: 'A', created_at: '', updated_at: '' }] } }),
  useWhatIfRun: () => ({ mutate: (b: unknown, o?: { onSuccess?: (r: unknown) => void }) => { run(b); o?.onSuccess?.(runResult); }, isPending: false, isError: false, error: null }),
  useSaveWhatIfScenario: () => ({ mutate: save, isPending: false, isError: false, error: null }),
  useHideWhatIfScenario: () => ({ mutate: hide, isPending: false, isError: false, error: null }),
  fetchWhatIfScenario: vi.fn(),
}));

runResult = {
  as_of: '2026-12-02', source: { kind: 'baseline', freeze_id: null, label: null, frozen_at: null }, adjustments: 1,
  totals: { sites: 2, affected: 1, later: 1, earlier: 0, unchanged: 1, base_end: '2026-12-20', cur_end: '2027-01-10', sim_end: '2027-01-24', delta_days: 14, vs_base_days: 35, avg_delta: 7, max_delta: 14, min_delta: 0 },
  regions: [{ region_id: 1, sites: 2, affected: 1, cur_end: '2027-01-10', sim_end: '2027-01-24', delta_days: 14, avg_delta: 7 }],
  sites: [{ site_id: 's1', site_code: 'TRP-1', region_id: 1, base_end: '2026-12-20', cur_end: '2027-01-10', sim_end: '2027-01-24', delta: 14, vs_base: 35 }],
};

describe('WhatIfPanel (N-134)', () => {
  beforeEach(() => { run.mockReset(); save.mockReset(); hide.mockReset(); enabled = true; canWrite = true; });
  it('renders nothing while the switch is off', () => {
    enabled = false;
    const { container } = render(<WhatIfPanel region="" />);
    expect(container.firstChild).toBeNull();
  });
  it('adds a supply delay, simulates and shows the effect on the end date', () => {
    render(<WhatIfPanel region="1" />);
    expect((screen.getByTestId('whatif-run') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByTestId('whatif-amount'), { target: { value: '14' } });
    fireEvent.click(screen.getByTestId('whatif-add'));
    expect(screen.getByTestId('whatif-adj-0').textContent).toContain('14 days');
    fireEvent.click(screen.getByTestId('whatif-run'));
    expect(run.mock.calls[0]?.[0]).toEqual({ freeze_id: null, region_id: 1, adjustments: [{ kind: 'supply_delay', days: 14 }] });
    expect(screen.getByTestId('whatif-sim-end').textContent).toBe('2027-01-24');
    expect(screen.getByTestId('whatif-delta').textContent).toContain('+14');
    expect(screen.getByTestId('whatif-affected').textContent).toContain('1 / 2');
    expect(screen.getByTestId('whatif-sites').textContent).toContain('TRP-1');
  });
  it('rejects out-of-range input before calling the server and saves a named scenario', () => {
    render(<WhatIfPanel region="" />);
    fireEvent.change(screen.getByTestId('whatif-amount'), { target: { value: '400' } });
    fireEvent.click(screen.getByTestId('whatif-add'));
    expect(screen.getByTestId('whatif-form-error').textContent).toContain('1 to 365');
    fireEvent.change(screen.getByTestId('whatif-amount'), { target: { value: '7' } });
    fireEvent.click(screen.getByTestId('whatif-add'));
    fireEvent.change(screen.getByTestId('whatif-freeze'), { target: { value: 'f1' } });
    fireEvent.change(screen.getByTestId('whatif-name'), { target: { value: ' Cable late ' } });
    fireEvent.click(screen.getByTestId('whatif-save'));
    expect(save.mock.calls[0]?.[0]).toEqual({ body: { name: 'Cable late', freeze_id: 'f1', region_id: null, adjustments: [{ kind: 'supply_delay', days: 7 }] } });
  });
  it('hides the save and hide controls for a reader', () => {
    canWrite = false;
    render(<WhatIfPanel region="" />);
    expect(screen.queryByTestId('whatif-save')).toBeNull();
    expect(screen.queryByTestId('whatif-hide-sc1')).toBeNull();
    expect(screen.getByTestId('whatif-open-sc1')).toBeTruthy();
  });
});
