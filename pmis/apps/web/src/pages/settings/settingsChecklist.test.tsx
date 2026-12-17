import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

afterEach(() => localStorage.removeItem('pmis.settings.attention'));

const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });

describe('Settings setup checklist and attention badges (SL-6)', () => {
  it('is off by default: a System Admin sees the switch but no checklist and no marks', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-attention-toggle', {}, { timeout: 10_000 })).not.toBeChecked();
    expect(screen.queryByTestId('settings-checklist')).toBeNull();
    expect(document.querySelector('[data-testid^="settings-attention-dot-"]')).toBeNull();
  });

  it('once switched on, the checklist shows, each open row links to its section, and its tab carries a mark', async () => {
    await signIn('pm');
    open();
    fireEvent.click(await screen.findByTestId('settings-attention-toggle', {}, { timeout: 10_000 }));
    const box = await screen.findByTestId('settings-checklist', {}, { timeout: 10_000 });
    expect(screen.getByTestId('settings-checklist-count')).toBeInTheDocument();
    const rows = box.querySelectorAll('li[data-state]');
    expect(rows.length).toBeGreaterThan(0);
    for (const r of Array.from(rows)) {
      const link = r.querySelector('a');
      if (r.getAttribute('data-state') === 'done') expect(link).toBeNull();
      else {
        expect(link?.getAttribute('href')).toMatch(/^\/admin\/settings\/[a-z]+\/[a-z]+$/);
        const [, , , tab] = link!.getAttribute('href')!.split('/');
        expect(screen.getByTestId(`settings-attention-dot-${tab}`)).toBeInTheDocument();
      }
    }
  });
});
