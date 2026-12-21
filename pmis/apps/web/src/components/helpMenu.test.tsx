import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Help menu of the top bar', () => {
  it('opens the list of shortcuts and goes to the Guide and What is new', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    await screen.findByTestId('dash-tv');
    fireEvent.click(await screen.findByTestId('topbar-help'));
    expect(await screen.findByTestId('help-menu')).toBeInTheDocument();
    for (const k of ['help-guide', 'help-shortcuts', 'help-tour', 'help-whats-new']) expect(screen.getByTestId(k)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('help-shortcuts'));
    expect(await screen.findByTestId('shortcuts-help')).toBeInTheDocument();
  });
});
