import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { AutomationHealth } from './AutomationHealth';

describe('AutomationHealth (S4)', () => {
  it('shows the cards, a broken link with a one-click open, and keeps Enforce off for a link that is not clean', async () => {
    await signIn('pm');
    renderApp(<AutomationHealth />);
    expect(await screen.findByTestId('ah-card-orphans')).toHaveTextContent('1');
    expect(screen.getByTestId('ah-orphans-issues-risk_entity_id')).toHaveTextContent('1 broken');
    expect(screen.getByTestId('ah-fix-r-bad')).toHaveAttribute('href', '/registers/issues?record=r-bad');
    expect(screen.getByTestId('ah-enforce-issues-risk_entity_id')).toBeDisabled();
    expect(screen.getByTestId('ah-clean-warehouse-procurement_order_id')).toBeInTheDocument();
    expect(screen.getByTestId('ah-rules-empty')).toBeInTheDocument();
  });

  it('switches Enforce on for a clean link with a reason, through the link catalogue', async () => {
    await signIn('pm');
    renderApp(<AutomationHealth />);
    const sw = await screen.findByTestId('ah-enforce-warehouse-procurement_order_id');
    await waitFor(() => expect(sw).toBeEnabled());
    await userEvent.click(sw);
    expect(await screen.findByTestId('ah-enforce-dialog')).toBeInTheDocument();
  });
});
