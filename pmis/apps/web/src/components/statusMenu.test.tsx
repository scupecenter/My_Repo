import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import type { RegisterRecord } from '@/api/types';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { StatusMenu } from './StatusMenu';

const rec = (allowed: string[]) => ({ id: 'r-1', state: 'entry', version: 1, levels_required: 3, allowed_actions: allowed, data: {} }) as unknown as RegisterRecord;
const on = async () => {
  const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
  await api.post('/__mock/step-up');
  await api.put('/settings/ui-features', { version: cur.version, body: { sections: { status_menu: { enabled: true } }, reason: 'test' } });
};

describe('status menu on a register row (LI-3)', () => {
  it('is the plain chip while the setting is off', async () => {
    await signIn('pm');
    renderApp(<StatusMenu rec={rec(['submit'])} registerKey="issues" tone="x" label="Entry" testid="s" />);
    expect(screen.getByTestId('s')).toBeInTheDocument();
    expect(screen.queryByTestId('s-menu')).toBeNull();
  });

  it('lists only the allowed steps and runs the existing submit', async () => {
    await signIn('pm');
    await on();
    let hit = '';
    server.use(http.post(`${API_BASE}/registers/issues/records/r-1/submit`, () => { hit = 'submit'; return HttpResponse.json({ ...rec([]), state: 'in_review', version: 2 }); }));
    const u = userEvent.setup();
    renderApp(<StatusMenu rec={rec(['submit', 'void', 'edit'])} registerKey="issues" tone="x" label="Entry" testid="s" />);
    await u.click(await screen.findByTestId('s-menu'));
    expect(screen.getByTestId('s-submit')).toBeInTheDocument();
    expect(screen.queryByTestId('s-approve')).toBeNull();
    expect(screen.queryByTestId('s-reject')).toBeNull();
    await u.click(screen.getByTestId('s-submit'));
    await waitFor(() => expect(hit).toBe('submit'));
  });

  it('shows the plain chip when nothing is allowed', async () => {
    await signIn('pm');
    await on();
    renderApp(<StatusMenu rec={rec(['edit'])} registerKey="issues" tone="x" label="Entry" testid="s" />);
    expect(screen.queryByTestId('s-menu')).toBeNull();
  });
});
