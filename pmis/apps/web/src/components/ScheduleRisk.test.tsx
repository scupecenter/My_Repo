import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SiteScheduleRisk } from './ScheduleRisk';

/** Schedule risk (0.15.8601, FT2-14): finish percentiles with dates, the chance for a target, the spread and the critical tasks. */
describe('schedule risk panel', () => {
  it('shows the percentiles, the chance, the histogram and the critical tasks', async () => {
    await signIn('pm');
    renderApp(<SiteScheduleRisk siteId="00000000-0000-4000-8000-000000000001" />);
    expect(await screen.findByTestId('sr-p80')).toHaveTextContent('2027-01-05');
    expect(screen.getByTestId('sr-p50')).toHaveTextContent('2026-12-31');
    expect(screen.getByTestId('sr-likely')).toHaveTextContent('2026-12-28');
    expect(screen.getByTestId('sr-chance')).toHaveTextContent('41.3% chance');
    expect(screen.getByTestId('sr-histogram').children).toHaveLength(12);
    expect(screen.getByTestId('sr-crit-T-CIV-02')).toHaveTextContent('96.4%');
    expect(screen.getByTestId('sr-crit-T-CIV-02').querySelector('a')).toHaveAttribute('href', expect.stringContaining('?task='));
  });

  it('prices another target date', async () => {
    await signIn('pm');
    renderApp(<SiteScheduleRisk siteId="00000000-0000-4000-8000-000000000001" />);
    fireEvent.change(await screen.findByTestId('sr-target'), { target: { value: '2027-01-12' } });
    expect(await screen.findByText(/92\.5% chance/)).toBeInTheDocument();
  });
});
