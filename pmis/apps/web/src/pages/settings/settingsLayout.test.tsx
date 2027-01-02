import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, readSelectOptions } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './Settings';
import { PMO_SETTINGS_AREAS, SETTINGS_GOALS, SETTINGS_GROUPS } from './settingsGroups';
import { sectionInfo } from './SettingsHome';
import { BRANDS, type Brand } from '@/lib/brands';
import { BrandPreview, brandSwatch, CARBON_PREVIEW_SWATCH } from './Identity';

const open = (path = '') => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings${path}` });

describe('Settings layout (grouped sidebar, start page, cards, goals)', () => {
  it('every tab is in exactly one group', () => {
    const all = SETTINGS_GROUPS.flatMap((g) => g.tabs);
    expect([...all].sort()).toEqual(SETTINGS_TABS.map((x) => x.key).sort());
    expect(new Set(all).size).toBe(all.length);
    expect(SETTINGS_GROUPS.map((g) => g.key)).toEqual(['core', 'experience', 'administration', 'pmo']);
  });
  it('every goal target is a real section or tab', () => {
    for (const g of SETTINGS_GOALS) for (const id of g.targets) expect(sectionInfo(id, true), `${g.key}: ${id}`).not.toBeNull();
  });

  it('every PMO area points at a real section', () => {
    for (const a of PMO_SETTINGS_AREAS) {
      expect(a.to, a.key).toBeTruthy();
      const id = a.to!.replace('/admin/settings/', '');
      expect(sectionInfo(id, true), `${a.key}: ${id}`).not.toBeNull();
    }
  });
  it('the start page lists the four hubs with every tab and its page count, and goal labels are words', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-hubs')).toBeInTheDocument();
    let tabs = 0; let pages = 0;
    for (const g of SETTINGS_GROUPS) {
      expect(screen.getByTestId(`settings-hub-${g.key}`)).toBeInTheDocument();
      expect(screen.getByTestId(`settings-hub-link-${g.key}`)).toHaveAttribute('href', `/admin/settings/group/${g.key}`);
      for (const k of g.tabs) {
        const tab = SETTINGS_TABS.find((x) => x.key === k)!;
        const n = tab.sections.length > 0 ? tab.sections.length : 1;
        tabs += 1; pages += n;
        expect(screen.getByTestId(`settings-hub-tab-${k}`)).toBeInTheDocument();
        expect(screen.getByTestId(`settings-hub-tab-count-${k}`)).toHaveTextContent(String(n));
      }
      const hubPages = g.tabs.reduce((sum, k) => { const tab = SETTINGS_TABS.find((x) => x.key === k)!; return sum + (tab.sections.length > 0 ? tab.sections.length : 1); }, 0);
      expect(screen.getByTestId(`settings-hub-count-${g.key}`)).toHaveTextContent(`${g.tabs.length} tabs · ${hubPages} pages`);
    }
    expect(tabs).toBe(SETTINGS_TABS.length);
    expect(pages).toBe(SETTINGS_TABS.reduce((sum, tab) => sum + (tab.sections.length > 0 ? tab.sections.length : 1), 0));
    for (const g of SETTINGS_GOALS) {
      const card = screen.getByTestId(`settings-goal-${g.key}`);
      expect(card.textContent).not.toContain('settings.goal');
      expect(card.querySelector('h3')?.textContent?.trim()).not.toBe('');
    }
  });
  it('All settings is grouped by hub, and the PMO hub lists every PMO section', async () => {
    await signIn('pm');
    const { unmount } = open('/all');
    expect(await screen.findByTestId('settings-index')).toBeInTheDocument();
    for (const g of SETTINGS_GROUPS) {
      const group = screen.getByTestId(`settings-index-group-${g.key}`);
      for (const k of g.tabs) expect(group.querySelector(`[data-testid="settings-index-${k}"]`), `${g.key}/${k}`).not.toBeNull();
    }
    unmount();
    open('/group/pmo');
    expect(await screen.findByTestId('settings-pmo-page')).toBeInTheDocument();
    for (const a of PMO_SETTINGS_AREAS) expect(screen.getByTestId(`settings-pmo-area-${a.key}`)).toBeInTheDocument();
    for (const x of SETTINGS_TABS.find((t) => t.key === 'pmo')!.sections) {
      // findByTestId, not getByTestId: the admin-only cycle card appears once the signed-in person loads.
      expect(await screen.findByTestId(`settings-card-pmo-${x.key}`)).toHaveAttribute('href', `/admin/settings/pmo/${x.key}#setting:pmo.${x.key}`);
    }
  });
  it('the start page shows the large search, the goals strip and the sidebar groups', async () => {
    await signIn('pm');
    open();
    expect(await screen.findByTestId('settings-home')).toBeInTheDocument();
    expect(screen.getAllByTestId('settings-search-input')).toHaveLength(1);
    expect(screen.getByTestId('settings-goals')).toBeInTheDocument();
    for (const g of ['core', 'experience', 'administration', 'pmo']) expect(screen.getByTestId(`settings-group-${g}`)).toBeInTheDocument();
    expect(screen.getByTestId('settings-tab-sla')).toBeInTheDocument();
  });
  it('a group opens as cards with the where-used line, and a live value where there is one', async () => {
    await signIn('pm');
    open('/group/experience');
    expect(await screen.findByTestId('settings-group-page-experience')).toBeInTheDocument();
    expect(await screen.findByTestId('settings-card-screens-field-mode')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('settings-card-values-screens-field-mode')).toHaveTextContent(/On|Off/));
  });
  it('a section can be starred and then shows on the start page', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const { unmount } = open('/screens/field-mode');
    await u.click(await screen.findByTestId('settings-star'));
    await waitFor(() => expect(screen.getByTestId('settings-star')).toHaveAttribute('aria-pressed', 'true'));
    unmount();
    open();
    expect(await screen.findByTestId('settings-star-link-screens-field-mode')).toBeInTheDocument();
  });
  it('the adapted shell marks the current sidebar item and section tab, and captions the client identity', async () => {
    await signIn('pm');
    open('/sla/rules');
    const tab = await screen.findByTestId('settings-tab-sla');
    expect(tab).toHaveAttribute('aria-current', 'page');
    expect(tab.className).toContain('sui-nav-link');
    const section = screen.getByTestId('settings-section-sla-rules');
    expect(section).toHaveAttribute('aria-current', 'page');
    expect(section.className).toContain('sui-tab-link');
    expect(screen.getByTestId('settings-tabs-sla')).toBeInTheDocument();
    expect(screen.getByTestId('settings-identity').textContent?.trim()).not.toBe('');
    expect(screen.getByTestId('settings-search-kbd')).toHaveTextContent('/');
    expect(screen.getByTestId('settings-search-input')).toHaveAttribute('role', 'combobox');
  });
  it('"/" moves focus to the search', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open('/sla/rules');
    await screen.findByTestId('settings-search-input');
    await u.keyboard('/');
    expect(screen.getByTestId('settings-search-input')).toHaveFocus();
  });

  it('identity profiles list generically from BRANDS, Carbon preview is safe before its swatch lands, and density is a clear menu row', async () => {
    // A profile listed before its own swatch lands (Carbon, from the design foundation) still previews.
    expect(brandSwatch('carbon' as unknown as Brand)).toBeDefined();
    expect(brandSwatch('__missing__' as unknown as Brand)).toBe(CARBON_PREVIEW_SWATCH);
    for (const b of BRANDS) expect(brandSwatch(b).accent).toBeTruthy();
    const preview = render(<BrandPreview brand={'carbon' as unknown as Brand} />);
    expect(screen.getByTestId('identity-preview-carbon')).toBeInTheDocument();
    preview.unmount();
    await signIn('pm');
    open('/identity');
    for (const b of BRANDS) {
      expect(await screen.findByTestId(`identity-card-${b}`)).toBeInTheDocument();
      expect(screen.getByTestId(`identity-preview-${b}`)).toBeInTheDocument();
    }
    const density = await screen.findByTestId('identity-def-density');
    expect(density.closest('label')).toHaveClass('sui-menu-row');
    expect(density.closest('label')).toHaveAttribute('data-dimension', 'density');
    expect((await readSelectOptions(userEvent.setup(), density)).map((o) => o.value)).toEqual(['', 'comfortable', 'standard', 'compact']);
    expect(screen.getByTestId('identity-status-locked')).toBeInTheDocument();
  });
});
