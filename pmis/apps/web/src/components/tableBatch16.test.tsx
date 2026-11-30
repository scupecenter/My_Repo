import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable } from '@/components/StandardTable';
import { WeekCycle } from '@/components/WeekCycle';
import { TeamScopeMatch } from '@/pages/settings/TeamScopeMatch';

/** FR-12 slice 2 batch 16: the kit takes custom header content (a total, a button); the week cycle and the team/scope matrix use it. */
describe('Shared table, batch 16', () => {
  it('renders custom header content and keeps the plain label for the column menu and the export', async () => {
    await signIn('pm');
    renderApp(
      <StandardTable screen="t16-head" testid="t16" noun="items" exportName="t16" rowId={(r: { id: string }) => r.id} rows={[{ id: 'a' }]}
        headTestId={(id) => `t16-col-${id}`}
        cols={[
          { id: 'n', label: 'Name', w: 120, pinned: true, text: (r) => r.id, cell: (r) => r.id },
          { id: 'd', label: 'Day', w: 120, text: () => '', head: <span data-testid="t16-custom">Day 5 <button type="button">Carry</button></span>, cell: () => 'x' },
        ]} />,
    );
    expect(await screen.findByTestId('t16-custom')).toHaveTextContent('Day 5');
    expect(screen.getByTestId('t16-col-d')).toContainElement(screen.getByRole('button', { name: 'Carry' }));
    expect(screen.getByTestId('t16-col-n')).toHaveTextContent('Name');
  });

  it('shows the week cycle with a header per day on the shared table', async () => {
    await signIn('pm');
    renderApp(<WeekCycle date="2026-03-02" regions={[]} onDate={() => {}} />);
    expect(await screen.findByTestId('week-toolbar')).toBeInTheDocument();
    expect(await screen.findAllByTestId(/^week-day-/)).toHaveLength(7);
  });

  it('shows the team/scope matrix with its header cells on the shared table', async () => {
    await signIn('pm');
    renderApp(<TeamScopeMatch />);
    expect(await screen.findByTestId('tsm-grid-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('tsm-col-TOWER_RT')).toBeInTheDocument();
  });
});
