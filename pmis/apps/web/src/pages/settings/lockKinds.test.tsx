import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';

/** Gap LNK-39: Settings > Data > Lock kinds, a read-only list of the lock catalogue. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/locks' });

describe('lock kinds list', () => {
  it('lists the six kinds with the open locks and has no edit control', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('lock-kinds-table')).toBeInTheDocument();
    for (const k of ['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record', 'site']) expect(screen.getByTestId(`lock-kind-${k}`)).toBeInTheDocument();
    expect(screen.getByTestId('lock-kind-open-register_record')).toHaveTextContent('2');
    expect(screen.getByTestId('lock-kind-open-site')).toHaveTextContent('1');
    const page = screen.getByTestId('page-lock-kinds');
    expect(within(page).queryByRole('button')).toBeNull();
    expect(within(page).queryByRole('checkbox')).toBeNull();
  }, 30_000);

  it('has English and Arabic text for every kind', () => {
    const kinds = ['wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record', 'site'];
    for (const lang of [en, ar] as { lockKinds: { k: Record<string, string> } }[]) for (const k of kinds) expect(lang.lockKinds.k[k]).toBeTruthy();
  });
});
