import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Goals } from './Goals';
import { SettingsRoutes } from './settings/Settings';

/** I-7 (contract 0.15.5004, migrations 4245 and 4228): the Goals screen, the goals visibility switch, and the record page endpoints. */
describe('Goals screen', () => {
  it('creates a goal with a reason, adds a key result and recounts it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/goals" element={<Goals />} /></Routes>, { route: '/goals' });
    await screen.findByTestId('goals-empty');
    await u.click(screen.getByTestId('goal-new'));
    await u.type(screen.getByTestId('goal-title-en'), 'Cut open snags');
    await u.type(screen.getByLabelText(/reason/i), 'Q4 target');
    await u.click(screen.getByTestId('goal-dialog-submit'));
    await screen.findByTestId('goal-detail');
    expect(screen.getByTestId('goal-progress').textContent).toBe('0%');
    await u.click(screen.getByTestId('kr-add'));
    await u.type(screen.getByTestId('kr-title'), 'Closed snags');
    await u.type(screen.getByLabelText(/reason/i), 'measure');
    await u.click(screen.getByTestId('kr-dialog-submit'));
    const refresh = await screen.findByLabelText('Recount');
    await u.click(refresh);
    await waitFor(() => expect(screen.getByTestId('goal-progress').textContent).toBe('100%'));
  });
});

describe('goals visibility and record page', () => {
  it('flips the switch with If-Match and a reason; a stale version is refused', async () => {
    await signIn('pm');
    const cur = await api.get<{ org_wide: boolean; version: number }>('/settings/goals-visibility');
    expect(cur.org_wide).toBe(false);
    const stale = await api.put('/settings/goals-visibility', { version: cur.version + 5, body: { org_wide: true, reason: 'open it' } }).then(() => 0, (e: { status: number }) => e.status);
    expect(stale).toBe(412);
    const ok = await api.put<{ org_wide: boolean; version: number }>('/settings/goals-visibility', { version: cur.version, body: { org_wide: true, reason: 'open it' } });
    expect(ok).toMatchObject({ org_wide: true, version: cur.version + 1 });
  });

  it('renders the switch screen in Settings', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/goals-visibility' });
    expect(await screen.findByTestId('goals-visibility-org')).toBeInTheDocument();
  });

  it('keeps a record page as blocks and bumps its version; a save needs a reason', async () => {
    await signIn('pm');
    const id = '11111111-1111-4111-8111-111111111111';
    const p = `/registers/risks/records/${id}/page`;
    expect((await api.get<{ version: number }>(p)).version).toBe(0);
    const bad = await api.put(p, { body: { blocks: [], reason: '' } }).then(() => 0, (e: { status: number }) => e.status);
    expect(bad).toBe(422);
    const r = await api.put<{ version: number; blocks: unknown[] }>(p, { body: { blocks: [{ type: 'paragraph', text: 'hi' }], reason: 'note' } });
    expect(r).toMatchObject({ version: 1 });
    expect(r.blocks).toHaveLength(1);
  });
});
