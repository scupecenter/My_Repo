import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { LastChangedBy } from './LastChangedBy';

/** R12: the line shows who last changed a setting; nothing for a setting never changed. */
describe('LastChangedBy', () => {
  it('shows the name for a changed setting', async () => {
    await signIn('pm');
    renderApp(<LastChangedBy settingKey="notifications.policy" />);
    expect(await screen.findByTestId('last-changed-notifications.policy')).toHaveTextContent('Layla Admin');
  });

  it('shows nothing for a setting never changed', async () => {
    await signIn('pm');
    const { container } = renderApp(<LastChangedBy settingKey="expiry.radar" />);
    await new Promise((r) => setTimeout(r, 100));
    expect(container.querySelector('[data-testid="last-changed-expiry.radar"]')).toBeNull();
  });
});
