import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { OnAirBoardCard } from '@/components/OnAirBoardCard';
import { ONAIR_BOARD_KEY } from '@/lib/celebrate';
import { MotionSettings } from '@/pages/settings/MotionSettings';
import { renderApp, signIn } from '@/test/utils';

afterEach(() => localStorage.removeItem(ONAIR_BOARD_KEY));

describe('On-Air board of the regions (N-115)', () => {
  it('ranks the regions, shows the month, the total and the streak, and ties share the rank', async () => {
    await signIn('pm');
    renderApp(<OnAirBoardCard />);
    expect(await screen.findByTestId('dash-onair-board')).toBeInTheDocument();
    expect(screen.getByTestId('onair-rank-Region 1')).toHaveTextContent('1');
    expect(screen.getByTestId('onair-month-Region 1')).toHaveTextContent('4');
    expect(screen.getByTestId('onair-streak-Region 1')).toHaveTextContent('5');
    expect(screen.getByTestId('onair-rank-Region 5')).toHaveTextContent('2');
    expect(screen.getByTestId('onair-rank-Middle')).toHaveTextContent('2');
    expect(screen.getByTestId('onair-streak-Region 7')).toHaveTextContent('No streak');
  });

  it('is hidden with the Settings switch off, and the switch is in Screens > Motion', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<MotionSettings />);
    const sw = await screen.findByTestId('motion-onair-board');
    expect(sw).toBeChecked();
    await u.click(sw);
    expect(localStorage.getItem(ONAIR_BOARD_KEY)).toBe('false');
    renderApp(<OnAirBoardCard />);
    await waitFor(() => expect(screen.queryByTestId('dash-onair-board')).toBeNull());
  });
});
