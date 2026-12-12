import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

vi.mock('@/components/EChart', () => ({ EChart: ({ label, testid }: { label: string; testid?: string }) => <div role="img" aria-label={label} data-testid={testid} /> }));

/** SUP-40 (decSM1): a System Admin whose own two-factor is off sees the banner on every screen; everyone else does not. */
describe('MFA banner (SUP-40)', () => {
  it('a System Admin with two-factor off sees the banner with a link to My Profile', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    const banner = await screen.findByTestId('mfa-banner');
    expect(banner).toHaveTextContent('Two-factor is off');
    expect(screen.getByTestId('mfa-banner-cta')).toHaveAttribute('href', '/profile');
  });

  it('a user who is not a System Admin does not see the banner', async () => {
    await signIn('engineer');
    renderApp(<App />, { route: '/dashboard' });
    await screen.findByTestId('breadcrumb');
    expect(screen.queryByTestId('mfa-banner')).toBeNull();
  });
});
