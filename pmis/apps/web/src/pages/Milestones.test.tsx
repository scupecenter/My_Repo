import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { MilestoneItem } from '@/api/milestones';
import { Milestones } from './Milestones';
import MilestoneToggle from '@/components/MilestoneToggle';

const TASK = '11111111-1111-4111-8111-111111111111';
const REC = '22222222-2222-4222-8222-222222222222';
const items: MilestoneItem[] = [
  { kind: 'task', id: TASK, entity_id: null, code: 'B10', title: 'Permit granted', site_id: null, site_code: 'S1', site_name: 'Site One', region_id: 6, state: 'open', date: '2026-12-20', link: '/sites/x', can_edit: true },
  { kind: 'record', id: REC, entity_id: REC, code: 'gecol', title: 'GECOL request', site_id: null, site_code: null, site_name: null, region_id: 6, state: 'approved', date: null, link: '/registers/gecol?record=x', can_edit: false },
];

const data = { v: items };
vi.mock('@/api/milestones', () => ({ useMilestones: () => ({ data: data.v, isLoading: false, isError: false, refetch: vi.fn() }) }));

describe('Milestones page (FT-12, 0.15.4255)', () => {
  it('lists flagged tasks with their date and flagged records with no date', () => {
    renderApp(<Milestones />);
    expect(screen.getByTestId('milestones-table')).toBeTruthy();
    expect(screen.getByTestId(`milestone-row-${TASK}`)).toHaveTextContent('2026-12-20');
    expect(screen.getByTestId(`milestone-row-${REC}`)).toHaveTextContent('—');
    // Only the row the caller may edit offers unmarking.
    expect(screen.getByTestId(`milestone-unmark-${TASK}`)).toBeTruthy();
    expect(screen.queryByTestId(`milestone-unmark-${REC}`)).toBeNull();
  });

  it('shows the empty state when nothing is flagged', () => {
    data.v = [];
    try {
      renderApp(<Milestones />);
      expect(screen.getByTestId('milestones-empty')).toBeTruthy();
    } finally {
      data.v = items;
    }
  });
});

describe('MilestoneToggle (FT-12, 0.15.4255)', () => {
  it('shows mark/unmark and calls back with the next value', async () => {
    const u = userEvent.setup();
    const onToggle = vi.fn();
    const { rerender } = renderApp(<MilestoneToggle marked={false} canEdit pending={false} onToggle={onToggle} />);
    await u.click(screen.getByTestId('milestone-toggle'));
    expect(onToggle).toHaveBeenCalledWith(true);
    rerender(<MilestoneToggle marked canEdit pending={false} onToggle={onToggle} />);
    expect(screen.getByTestId('milestone-toggle')).toHaveAttribute('aria-pressed', 'true');
  });

  it('is hidden when the caller may not mark', () => {
    renderApp(<MilestoneToggle marked={false} canEdit={false} pending={false} onToggle={vi.fn()} />);
    expect(screen.queryByTestId('milestone-toggle')).toBeNull();
  });
});
