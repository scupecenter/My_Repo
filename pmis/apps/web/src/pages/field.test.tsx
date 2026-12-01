import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';

// Field mode (N-093): the bottom tab bar of the field screen switches between Tasks, Snags and the Queue; the badge on the Queue tab counts the waiting and attention actions.

async function enableFieldMode() {
  const cur = await api.get<{ version: number }>('/settings/ui-features');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { field_pwa: { enabled: true, cache_hours: 24, max_queue: 50, max_photo_mb: 8, sync_seconds: 60 } }, reason: 'Field mode on for the test' } });
}

describe('Field mode page', () => {
  it('shows the bottom tab bar; the tabs switch between Tasks, Snags and the Queue', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    await enableFieldMode();
    renderApp(<App />, { route: '/field' });
    const bar = await screen.findByTestId('field-tabs');
    // the Tasks tab is the one the screen opens on
    expect(await screen.findByTestId('field-tasks')).toBeInTheDocument();
    expect(screen.queryByTestId('field-snags')).not.toBeInTheDocument();
    expect(screen.queryByTestId('field-queue')).not.toBeInTheDocument();
    expect(within(bar).getByTestId('field-tab-tasks')).toHaveAttribute('aria-current', 'page');
    const u = userEvent.setup();
    await u.click(within(bar).getByTestId('field-tab-queue'));
    expect(await screen.findByTestId('field-queue')).toBeInTheDocument();
    expect(screen.queryByTestId('field-tasks')).not.toBeInTheDocument();
    expect(within(bar).getByTestId('field-tab-queue')).toHaveAttribute('aria-current', 'page');
    await u.click(within(bar).getByTestId('field-tab-snags'));
    expect(await screen.findByTestId('field-snags')).toBeInTheDocument();
    expect(screen.queryByTestId('field-queue')).not.toBeInTheDocument();
  });
});
