import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RslTolerancePanel } from './RslTolerancePanel';

const st = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock('@/api/settings', () => ({
  useDashboardRslTolerance: () => ({ data: st.data }),
  useSetDashboardRslTolerance: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

const row = (over: Record<string, unknown>) => ({ tolerance_db: 3, default_db: 3, version: 1, can_edit: true, updated_at: null, updated_by: null, ...over });

describe('RslTolerancePanel', () => {
  it('draws nothing until the setting is read', () => {
    st.data = undefined;
    render(<RslTolerancePanel />);
    expect(screen.queryByTestId('dsettings-rsl')).toBeNull();
  });
  it('lets an administrator change it', () => {
    st.data = row({});
    render(<RslTolerancePanel />);
    expect(screen.getByTestId('dsettings-rsl-change')).toBeInTheDocument();
    expect(screen.queryByTestId('dsettings-rsl-readonly')).toBeNull();
  });
  it('is read only for everyone else', () => {
    st.data = row({ can_edit: false });
    render(<RslTolerancePanel />);
    expect(screen.getByTestId('dsettings-rsl-readonly')).toBeInTheDocument();
    expect(screen.queryByTestId('dsettings-rsl-change')).toBeNull();
  });
});
