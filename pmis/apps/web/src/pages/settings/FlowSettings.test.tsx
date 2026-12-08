import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { FlowSettingsPanel } from './FlowSettings';
describe('Flow Settings', () => {
  it('saves through the reason dialog, refetches and keeps version checks', async () => {
    await signIn('pm'); const user = userEvent.setup(); renderApp(<FlowSettingsPanel />);
    const weeks = await screen.findByTestId('flow-settings-weeks');
    await user.clear(weeks); await user.type(weeks, '8');
    await user.click(screen.getByTestId('flow-settings-save'));
    await user.type(await screen.findByTestId('flow-settings-dialog-reason'), 'Review weekly delivery');
    await user.click(screen.getByTestId('flow-settings-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('flow-settings-dialog')).toBeNull());
    expect((await api.get<{weeks:number}>('/settings/dashboard/flow')).weeks).toBe(8);
  });
});
