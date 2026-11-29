import { describe, expect, it, beforeAll } from 'vitest';
import i18n from 'i18next';
import '@/i18n';
import { searchSettings, settingsCatalog } from './settingsSearch';
import { SETTINGS_TABS } from './settingsTabs';

const t = (k: string): string => i18n.t(k);

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('settingsCatalog', () => {
  it('has one entry per tab and per section, plus the index page', () => {
    const cat = settingsCatalog();
    const sections = SETTINGS_TABS.flatMap((tab) => tab.sections.map((s) => `sec:${tab.key}/${s.key}`));
    const tabs = SETTINGS_TABS.map((tab) => `tab:${tab.key}`);
    expect(cat.map((e) => e.id).sort()).toEqual(['page:all', ...tabs, ...sections].sort());
  });

  it('routes a section to its tab path', () => {
    const lists = settingsCatalog().find((e) => e.id === 'sec:registers/lists')!;
    expect(lists.to).toBe('/admin/settings/registers/lists');
  });
});

describe('searchSettings', () => {
  it('finds a section by its English name', () => {
    const hits = searchSettings('weights', t, { isAdmin: true });
    expect(hits[0]?.entry.id).toBe('sec:sla/weights');
  });

  it('finds a section by an old or everyday word', () => {
    const hits = searchSettings('dropdown', t, { isAdmin: true });
    expect(hits.map((h) => h.entry.id)).toContain('sec:registers/lists');
  });

  it('finds by the tab name and shows the tab under a section hit', () => {
    const hits = searchSettings('registers', t, { isAdmin: true });
    expect(hits[0]?.entry.id).toBe('tab:registers');
    const lists = searchSettings('lists', t, { isAdmin: true }).find((h) => h.entry.id === 'sec:registers/lists')!;
    expect(lists.tab).toBeTruthy();
  });

  it('hides admin-only sections from people who are not System Admins', () => {
    const asAdmin = searchSettings('recycle', t, { isAdmin: true }).map((h) => h.entry.id);
    const asUser = searchSettings('recycle', t, { isAdmin: false }).map((h) => h.entry.id);
    expect(asAdmin).toContain('sec:registers/recycle');
    expect(asUser).not.toContain('sec:registers/recycle');
  });

  it('answers in Arabic too', async () => {
    await i18n.changeLanguage('ar');
    const hits = searchSettings('عطلات', (k) => i18n.t(k), { isAdmin: true });
    expect(hits.map((h) => h.entry.id)).toContain('sec:sla/calendar');
    await i18n.changeLanguage('en');
  });

  it('is empty for an empty term', () => {
    expect(searchSettings('   ', t, { isAdmin: true })).toEqual([]);
  });
});
