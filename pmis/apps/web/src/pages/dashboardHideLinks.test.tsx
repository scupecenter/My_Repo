import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { DashboardOps } from '@/api/dashboard';
import { OpsApprovalsCard } from './dashboardApprovals';
import { OpsQualityCard } from './dashboardQuality';
import { OpsScorecardCard } from './dashboardScorecard';

/** DB-N part 3: a card whose data is unavailable to the person shows the No access line and no link to a screen they cannot use. */
const ops = { quality: { available: false }, approvals: { available: false }, contractor_scorecard: { available: false } } as unknown as DashboardOps;
const view = (el: JSX.Element) => render(<MemoryRouter>{el}</MemoryRouter>);

describe('dashboard cards hide their links when the data is unavailable', () => {
  it.each([
    ['quality', <OpsQualityCard key="q" ops={ops} />, 'dash-quality-unavailable'],
    ['approvals', <OpsApprovalsCard key="a" ops={ops} />, 'dash-approvals-unavailable'],
    ['scorecard', <OpsScorecardCard key="s" ops={ops} />, 'dash-scorecard-unavailable'],
  ])('%s card', (_n, el, id) => {
    view(el);
    expect(screen.getByTestId(id)).toHaveAttribute('data-no-access', 'true');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
