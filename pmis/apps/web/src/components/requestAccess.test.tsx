import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { NoPermission } from '@/components/States';
import { renderApp } from '@/test/utils';

/** N-045 (option B): the locked-area state offers "Request access"; it only notifies the administrators. */
describe('NoPermission request access', () => {
  it('sends the request once and confirms it', async () => {
    const u = userEvent.setup();
    renderApp(<NoPermission />);
    await u.click(screen.getByTestId('state-no-permission-request'));
    expect(await screen.findByTestId('state-no-permission-sent')).toBeInTheDocument();
    expect(screen.queryByTestId('state-no-permission-request')).toBeNull();
  });
});
