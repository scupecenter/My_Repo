import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

describe('Settings setup checklist and attention badges (SL-6)', () => {
  it('a System Admin sees the checklist on Settings > All, each open row links to its section, and its tab carries a mark', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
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
        expect(screen.getByTestId(`settings-dot-${tab}`)).toBeInTheDocument();
      }
    }
  });
});
