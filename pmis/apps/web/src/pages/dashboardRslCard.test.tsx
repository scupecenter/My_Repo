import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DashboardExtras } from '@/api/dashboard';
import { RslToleranceCard } from './dashboardRslCard';

const bins = ['lt_m9', 'm9_m6', 'm6_m3', 'm3_m1', 'pm1', 'p1_p3', 'p3_p6', 'p6_p9', 'gt_p9'].map((code, i) => ({ code, min_db: null, max_db: null, count: i }));
const ex = (rsl: unknown) => ({ rsl_deviation: rsl }) as unknown as DashboardExtras;

describe('RslToleranceCard', () => {
  it('draws nothing while the answer is loading', () => {
    render(<RslToleranceCard ex={undefined} />);
    expect(screen.queryByTestId('dash-rsl')).toBeNull();
  });
  it('shows the count outside the tolerance and one row per bin', () => {
    render(<RslToleranceCard ex={ex({ available: true, tolerance_db: 3, links_total: 36, outside_tolerance: 9, bins })} />);
    expect(screen.getByTestId('dash-rsl-summary')).toBeInTheDocument();
    expect(screen.getByTestId('dash-rsl-bins').querySelectorAll('li')).toHaveLength(9);
    expect(screen.getByTestId('dash-rsl-bin-gt_p9')).toHaveTextContent('8');
  });
  it('says so when the caller cannot see the sites or there are no values', () => {
    const { unmount } = render(<RslToleranceCard ex={ex({ available: false, tolerance_db: null, links_total: null, outside_tolerance: null, bins: null })} />);
    expect(screen.getByTestId('dash-rsl-unavailable')).toBeInTheDocument();
    unmount();
    render(<RslToleranceCard ex={ex({ available: true, tolerance_db: 3, links_total: 0, outside_tolerance: 0, bins })} />);
    expect(screen.getByTestId('dash-rsl-none')).toBeInTheDocument();
  });
});
