import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('sidebar footer', () => {
  it('shows the connection state and the System health link to a System Admin only', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    expect(await screen.findByTestId('sidebar-footer')).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-conn')).toHaveAttribute('data-state', 'online');
    expect(await screen.findByTestId('sidebar-health')).toHaveAttribute('href', '/admin/logs/system');
  });
  it('does not show the link to a person who is not a System Admin', async () => {
    await signIn('engineer');
    renderApp(<App />, { route: '/dashboard' });
    expect(await screen.findByTestId('sidebar-footer')).toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-health')).not.toBeInTheDocument();
  });
});
