import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { fold, matches } from './SettingsSearch';
import { SettingsRoutes, SETTINGS_TABS } from './Settings';
import { WHERE_USED } from './settingsWhereUsed';

describe('Settings search and where used (spec settings-search-where-used)', () => {
  it('every section and every section-less tab has a where-used entry in both languages', () => {
    for (const tab of SETTINGS_TABS) {
      const ids = tab.sections.length ? tab.sections.map((s) => `${tab.key}/${s.key}`) : [tab.key];
      for (const id of ids) {
        expect(WHERE_USED[id], id).toBeDefined();
        expect(WHERE_USED[id]!.en.length, id).toBeGreaterThan(10);
        expect(WHERE_USED[id]!.ar.length, id).toBeGreaterThan(10);
      }
    }
  });

  it('matches every word of the query, ignoring case and tatweel', () => {
    expect(matches('due DATES', 'Task due dates and late flags')).toBe(true);
    expect(matches('due holiday', 'Task due dates')).toBe(false);
    expect(matches('', 'anything')).toBe(false);
    expect(fold('الإعـدادات')).toBe('الإعدادات');
  });

  it('finds a section by what it does and opens it; shows where it is used', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    await u.type(await screen.findByTestId('settings-search-input', {}, { timeout: 8000 }), 'holidays');
    const hit = await screen.findByTestId('settings-search-result-sec-sla-calendar');
    expect(hit).toHaveTextContent('Calendar');
    await u.click(hit);
    expect(await screen.findByTestId('where-used-sla-calendar')).toHaveTextContent('Where this is used');
    await u.type(screen.getByTestId('settings-search-input'), 'zzzzqq');
    expect(await screen.findByTestId('settings-search-empty')).toBeInTheDocument();
  }, 30_000);
});
