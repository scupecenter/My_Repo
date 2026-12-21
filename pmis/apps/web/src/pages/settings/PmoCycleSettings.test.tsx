import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { PmoCycleSettings } from './PmoCycleSettings';

const mutateAsync = vi.fn().mockResolvedValue({});
vi.mock('@/api/dailyPlan', () => ({
  usePmoCycleSettings: () => ({
    data: {
      version: 3,
      enabled: false,
      routing: { vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PROJ_SUPPORT' },
      assignees: {},
      pmo_approver_role: 'PMO_MANAGER',
    },
  }),
  useSetPmoCycleSettings: () => ({ mutateAsync, isPending: false, error: null }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

/** Settings > PMO > PMO cycle (12527): the specialist routing screen of the unified PMO request. */
describe('PMO cycle settings', () => {
  it('shows the routing off by default and saves it with a reason and the version', async () => {
    const u = userEvent.setup();
    render(<PmoCycleSettings />);
    expect(screen.getByTestId('page-pmo-cycle')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-cycle-enabled')).not.toBeChecked();
    expect(screen.getByTestId('pmo-cycle-routing-vehicle')).toHaveValue('FLEET_DISPATCHER');
    expect(screen.getByTestId('pmo-cycle-routing-advance')).toHaveValue('FIN_ADVISOR');
    expect(screen.getByTestId('pmo-cycle-routing-assignment')).toHaveValue('PROJ_SUPPORT');
    expect(screen.getByTestId('pmo-cycle-approver')).toHaveValue('PMO_MANAGER');
    expect(screen.getByTestId('pmo-cycle-save')).toBeDisabled();
    await u.type(screen.getByTestId('pmo-cycle-reason'), 'activate the PMO cycle');
    await u.click(screen.getByTestId('pmo-cycle-enabled'));
    await u.click(screen.getByTestId('pmo-cycle-save'));
    expect(mutateAsync).toHaveBeenCalledWith(expect.objectContaining({
      version: 3,
      reason: 'activate the PMO cycle',
      enabled: true,
      routing: { vehicle: 'FLEET_DISPATCHER', advance: 'FIN_ADVISOR', assignment: 'PROJ_SUPPORT' },
      assignees: {},
      pmo_approver_role: 'PMO_MANAGER',
    }));
  });
});
