import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('shortcut list', () => {
  it('? opens the list', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/dashboard' });
    await screen.findByTestId('dash-tv');
    // Same lost-keypress race as quickTour.test.tsx (#4371 Web): '?' fired before Shell's
    // passive-effect listener attaches is gone; pressing it is idempotent while open.
    await waitFor(() => {
      fireEvent.keyDown(document.body, { key: '?' });
      expect(screen.getByTestId('shortcuts-help')).toBeInTheDocument();
    });
    expect(screen.getByTestId('shortcut-s')).toBeInTheDocument();
    expect(screen.getByTestId('shortcut-dash-cards')).toBeInTheDocument();
  });
});
