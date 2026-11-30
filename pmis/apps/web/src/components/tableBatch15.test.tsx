import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { NotificationPrefsSection } from '@/components/NotificationPrefsSection';
import { CompanyScoreBody } from '@/components/CompanyScoreCard';
import type { CompanyScore } from '@/api/companyScore';

/** FR-12 slice 2 batch 15: personal notification prefs matrix, batch review, company score factors, dashboard shares on the shared table. */
describe('Shared table, batch 15', () => {
  it('shows the personal notification prefs as a grouped shared table', async () => {
    await signIn('pm');
    renderApp(<NotificationPrefsSection />);
    expect(await screen.findByTestId('npp-types-toolbar')).toBeInTheDocument();
    expect(screen.getByTestId('npp-types-search')).toBeInTheDocument();
    // group header rows from the type categories
    const groupRows = screen.getAllByTestId(/^npp-types-group-/);
    expect(groupRows.length).toBeGreaterThan(0);
  });

  it('shows the company score factors on the shared table', async () => {
    const score = {
      score: 80,
      factors: [
        { factor: 'schedule', value: 80, used_weight: 30 },
        { factor: 'cost_of_delay', value: null, used_weight: 10 },
      ],
      flow: { late_tasks: 0, tasks: 0, late_days: 0, started_in_time: 0, sites: 0, avg_days_assigned_to_access: null, avg_days_access_to_start: null, delay_cost: null, currency: null },
      adjustments: [],
    } as unknown as CompanyScore;
    renderApp(<CompanyScoreBody s={score} />);
    expect(await screen.findByTestId('score-factors-body')).toBeInTheDocument();
    expect(screen.getByTestId('factor-schedule')).toHaveTextContent('80');
    expect(screen.getByTestId('factor-cost_of_delay')).toHaveTextContent(/no data/i);
  });
});
