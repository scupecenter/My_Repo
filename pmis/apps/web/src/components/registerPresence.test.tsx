import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from '@/pages/Register';

/** 0.15.4835 (migration 4835, Who is working b2): the avatar stack on the register and the Away chips of the record drawer. */
const firstRecord = async () => {
  const list = await api.get<{ items: { id: string }[] }>('/registers/procurement/records', { query: { limit: 1 } });
  return list.items[0]!.id;
};
const seed = (entity: string, extra: Record<string, unknown> = {}) =>
  api.post('/__mock/presence-seed', { body: { kind: 'record', entity_id: entity, name: 'Demo User 02', register: 'procurement', record_label: 'PR-T-0001', ...extra } });

describe('Who is working: the register roster (0.15.4835)', () => {
  beforeEach(() => { localStorage.removeItem('pmis.mock.presence'); });
  it('shows the editors of the register as avatars; a click opens their record and the drawer marks an idle editor Away', async () => {
    await signIn('pm');
    const id = await firstRecord();
    await seed(id, { away: true });
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/procurement' });
    const stack = await screen.findByTestId('register-presence', undefined, { timeout: 10_000 });
    const av = await screen.findByTestId('presence-avatar-__other');
    expect(stack).toContainElement(av);
    expect(av.getAttribute('aria-label')).toContain('PR-T-0001');

    // The hover card names the record; a click goes to that record (the drawer, the default open mode).
    await userEvent.hover(av);
    const card = await screen.findByTestId('presence-card-__other');
    expect(card).toHaveTextContent('Demo User 02');
    expect(card).toHaveTextContent('PR-T-0001');
    expect(card).toHaveTextContent('Away');
    await userEvent.click(av);
    await screen.findByTestId('reg-close');
    const notice = await screen.findByTestId('reg-editing-notice');
    expect(notice).toHaveTextContent('Demo User 02');
    await screen.findByTestId('reg-editing-notice-away-__other');
  }, 30_000);

  it('never lists the caller themself', async () => {
    await signIn('pm');
    const id = await firstRecord();
    await api.post('/presence/editing', { body: { kind: 'record', entity_id: id } });
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/procurement' });
    await screen.findByTestId('register-count', undefined, { timeout: 10_000 });
    await waitFor(async () => {
      expect((await api.get<{ editors: unknown[] }>('/presence/editing/register', { query: { key: 'procurement' } })).editors).toEqual([]);
    });
    expect(screen.queryByTestId('register-presence')).not.toBeInTheDocument();
  }, 30_000);

  it('has the same new presence keys in English and Arabic', () => {
    const keys = (d: unknown) => Object.keys((d as Record<string, Record<string, unknown>>).presence).sort();
    expect(keys(ar)).toEqual(keys(en));
    expect(keys(en)).toEqual(expect.arrayContaining(['who_working', 'field_record', 'field_since', 'away', 'open_record']));
  });
});
