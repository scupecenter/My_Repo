import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Shell } from '@/components/Shell';
import { SettingsRoutes } from '@/pages/settings/Settings';
import { renderApp, signIn } from '@/test/utils';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Vitest serves CSS imports empty, so the stylesheet is read from disk (as in settingsGuardInventory.test.ts).
const primerShellCss = readFileSync(join(__dirname, '..', 'styles', 'primerShell.css'), 'utf8');

/**
 * Primer shell slice (Master 8433-8438, carrier #3984): shell/top/side menus,
 * favourites and grouped Settings share one presentation foundation above every
 * colour/identity profile. Behaviour, positions, permissions and status colours
 * are unchanged; Arabic RTL/Cairo and the density preference keep working.
 */
const shell = (locale: 'en' | 'ar' = 'en') =>
  renderApp(<Routes><Route element={<Shell />}><Route path="*" element={<div />} /></Route></Routes>, { route: '/my-work', locale });

describe('Primer shell presentation', () => {
  it('side menu, top menu and favourites use the Primer shell classes and keep their order', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    shell();
    const sidebar = await screen.findByTestId('sidebar');
    expect(sidebar).toHaveClass('primer-sidebar');
    expect(screen.getByTestId('topbar')).toHaveClass('primer-topbar');
    expect(screen.getByTestId('topbar-search')).toHaveClass('primer-topbar-search');
    expect(screen.getByTestId('breadcrumb')).toHaveClass('primer-breadcrumb');
    expect(screen.getByTestId('nav-search')).toHaveClass('primer-nav-search');
    const dashboard = await screen.findByTestId('nav-dashboard');
    expect(dashboard).toHaveClass('primer-nav-link');
    // Dashboard stays first, above Favourites and every group.
    const nav = sidebar.querySelector('nav')!;
    expect(nav.querySelector('[data-testid]')).toHaveAttribute('data-testid', 'nav-first');

    await u.click(await screen.findByTestId('nav-pin-approvals'));
    const favourites = await screen.findByTestId('nav-favourites');
    expect(favourites).toHaveClass('primer-nav-section');
    expect(favourites.querySelector('.primer-nav-section-title')).toHaveTextContent('Favourites');
    expect(screen.getByTestId('nav-fav-approvals')).toHaveClass('primer-nav-link');
    expect(screen.getByTestId('fav-remove-approvals')).toHaveClass('primer-nav-action');
    expect(screen.getByTestId('nav-pin-approvals')).toHaveAttribute('aria-pressed', 'true');
    // Favourites sit above the grouped headings, as before.
    expect(favourites.compareDocumentPosition(screen.getByTestId('nav-group-work')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    await u.click(screen.getByTestId('topbar-user'));
    const menu = await screen.findByTestId('user-menu');
    expect(menu).toHaveClass('primer-menu');
    expect(screen.getByTestId('user-menu-appearance')).toHaveClass('primer-menu-item');
  });

  it('the current side item is marked for assistive technology and the rail centres icons', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    shell();
    const current = await screen.findByTestId('nav-my_work');
    await waitFor(() => expect(current).toHaveAttribute('aria-current', 'page'));
    expect(current).toHaveClass('primer-nav-link-active');
    await u.click(screen.getByTestId('topbar-collapse'));
    await waitFor(() => expect(screen.getByTestId('nav-my_work')).toHaveAttribute('data-compact', 'true'));
  });

  it('Arabic keeps the same shell structure (RTL mirrors through logical properties)', async () => {
    await signIn('pm');
    shell('ar');
    expect(await screen.findByTestId('sidebar')).toHaveClass('primer-sidebar');
    expect(screen.getByTestId('topbar')).toHaveClass('primer-topbar');
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('grouped Settings panels use the shell surface and keep the grouped sidebar', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings' });
    expect(await screen.findByTestId('settings-aside')).toHaveClass('primer-settings-aside');
    for (const g of ['core', 'experience', 'administration', 'pmo']) {
      expect(screen.getByTestId(`settings-group-${g}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('settings-tab-home')).toHaveClass('sui-nav-link');
  });

  it('the stylesheet is token-driven, logical, density-aware and touches no status colour', () => {
    for (const needle of [
      '.primer-sidebar', '.primer-topbar', '.primer-nav-link', '.primer-nav-section',
      '.primer-menu', '.primer-settings-aside',
      "html[data-ui-density='compact']", "html[data-ui-density='comfortable']",
      'inset-inline-start', 'border-inline-end', 'padding-inline',
      'var(--sideSel)', 'var(--sideMark)', 'var(--accent)',
      '@media (prefers-reduced-motion: reduce)',
    ]) expect(primerShellCss, needle).toContain(needle);
    // Status colours and page content (Dashboard/maps/tables) are never restyled here.
    for (const banned of ['--done', '--late', '--wait', '--open', '[data-testid=\'page-dashboard\']', '\ntable', ' table ', '.gx-']) {
      expect(primerShellCss, banned).not.toContain(banned);
    }
    // No physical left/right positioning: RTL must mirror from the same rules.
    expect(primerShellCss).not.toMatch(/(^|[^-])(left|right)\s*:/m);
  });
});
