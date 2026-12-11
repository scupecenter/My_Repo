import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { fold, matches, parseModifiedQuery, registryHits, countHitsByGroup } from './SettingsSearch';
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
    const hit = await screen.findByTestId('settings-search-hit-0');
    expect(hit).toHaveTextContent('Calendar');
    await u.click(hit);
    expect(await screen.findByTestId('where-used-sla-calendar')).toHaveTextContent('Where this is used');
    await u.type(screen.getByTestId('settings-search-input'), 'zzzzqq');
    expect(await screen.findByTestId('settings-search-none')).toBeInTheDocument();
  }, 30_000);

  it('@modified keeps only the changed settings; the token is stripped from the text', () => {
    expect(parseModifiedQuery('notification @modified')).toEqual({ text: 'notification', changedOnly: true });
    expect(parseModifiedQuery('@modified idle')).toEqual({ text: 'idle', changedOnly: true });
    expect(parseModifiedQuery('idle')).toEqual({ text: 'idle', changedOnly: false });
  });

  it('finds a single setting by its content and synonyms, in both languages', () => {
    expect(registryHits('idle', 'en', true, true).map((h) => h.key)).toContain('tasks.idle_alert');
    expect(registryHits('تنبيه', 'ar', true, true).map((h) => h.key)).toContain('notifications.policy');
    expect(registryHits('holidays', 'en', true, true).map((h) => h.key)).toContain('calendar.holiday_import_existing');
    expect(registryHits('pmo', 'en', true, true).map((h) => h.key)).toHaveLength(5);
    expect(registryHits('zzzzqq', 'en', true, true)).toHaveLength(0);
  });

  it('never shows a hidden setting: admin-only entries only for system administrators, security only for its viewers', () => {
    expect(registryHits('invitation', 'en', false, true)).toHaveLength(0);
    expect(registryHits('invitation', 'en', true, true).map((h) => h.key)).toContain('invitations.expiry_hours');
    expect(registryHits('dlp', 'en', true, false)).toHaveLength(0);
    expect(registryHits('dlp', 'en', true, true).map((h) => h.key)).toEqual(['dlp.months.cw', 'dlp.months.te']);
  });

  it('counts the matches per group', () => {
    const hits = registryHits('pmo', 'en', true, true);
    expect(countHitsByGroup(hits)).toEqual({ pmo: 5 });
  });

  it('shows a registry hit with a deep link and the counters per group', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    await u.type(await screen.findByTestId('settings-search-input', {}, { timeout: 8000 }), 'idle');
    const registryHit = await screen.findByTestId('settings-search-hit-2');
    expect(registryHit.getAttribute('href')).toContain('#setting:tasks.idle_alert');
    expect(screen.getByTestId('settings-search-count-workflow')).toHaveTextContent('(3)');
    expect(screen.getByTestId('settings-search-count-screens')).toHaveTextContent('(1)');
  }, 30_000);

  it('the Changed-only button turns the filter on; changed-only with no server answer shows nothing local', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/all' });
    const toggle = await screen.findByTestId('settings-search-modified', {}, { timeout: 8000 });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await u.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await u.type(await screen.findByTestId('settings-search-input'), 'notification');
    expect(await screen.findByTestId('settings-search-none')).toBeInTheDocument();
  }, 30_000);
});
