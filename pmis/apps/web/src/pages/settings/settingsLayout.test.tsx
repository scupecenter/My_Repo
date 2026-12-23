import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, readSelectOptions } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './Settings';
import { SETTINGS_GOALS, SETTINGS_GROUPS } from './settingsGroups';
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
