import { screen, waitFor } from '@testing-library/react';
import { Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { LEGACY_SETTINGS_PATHS, SETTINGS_GROUPS, SETTINGS_TABS, SettingsRoutes } from './settings/Settings';

/** F19: the 11 Settings tabs. An old tab route opens its new tab and section, and keeps the query string. */
function Probe() {
  const l = useLocation();
  return <div data-testid="probe">{`${l.pathname}${l.search}${l.hash}`}</div>;
}
const at = (route: string, opts = {}) => renderApp(<><Probe /><Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes></>, { route, ...opts });
const probe = () => screen.getByTestId('probe').textContent;

describe('F19: Settings tabs and old routes', () => {
  beforeEach(async () => { await signIn('pm'); });

  it('has the 11 one-word tabs of the plan plus the F20 dashboard tab and the Access tab', () => {
    expect(SETTINGS_TABS.map((t) => t.key)).toEqual(['sla', 'workflow', 'registers', 'documents', 'data', 'mail', 'alerts', 'security', 'screens', 'access', 'identity']); // Settings merge 2026-11-25: 14 tabs became 9
  });

  it.each([
    ['freeze', '/admin/settings/rules-automation/workflow/freeze'],
    ['idle', '/admin/settings/rules-automation/workflow/idle'],
    ['dlp', '/admin/settings/security/security/dlp'],
    ['notifications', '/admin/settings/notifications-mail/alerts/policy'],
    ['alerts', '/admin/settings/notifications-mail/alerts/policy'],
    ['ddl', '/admin/settings/registers-data/registers/lists'],
    ['weights', '/admin/settings/rules-automation/sla/weights'],
    ['dashboard', '/admin/settings/setup/screens/dashboard'],
    ['display', '/admin/settings/setup/screens/tables'],
    ['my-work', '/admin/settings/setup/screens/daily-plan'],
    ['my-work/daily-plan', '/admin/settings/setup/screens/daily-plan'],
    ['sla/dlp', '/admin/settings/security/security/dlp'],
    ['documents/mail', '/admin/settings/notifications-mail/alerts/mail'],
    ['retention', '/admin/settings/security/security/retention'],
    ['staff-visibility', '/admin/settings/security/security/staff'],
    ['team-scope', '/admin/settings/registers-data/registers/team-scope'],
    ['contractor-rules', '/admin/settings/registers-data/registers/contractors'],
    ['gecol-order', '/admin/settings/registers-data/registers/gecol'],
    ['register-columns', '/admin/settings/registers-data/registers/columns'],
    ['lists', '/admin/settings/registers-data/registers/lists'],
    ['mail-kinds', '/admin/settings/notifications-mail/alerts/mail'],
    ['imports', '/admin/settings/registers-data/data/imports'],
    ['historical-waiver', '/admin/settings/registers-data/data/historical'],
    ['sla', '/admin/settings/rules-automation/sla/rules'],
    ['workflow', '/admin/settings/rules-automation/workflow/editor'],
    ['documents', '/admin/settings/registers-data/documents/types'],
    ['documents/library', '/admin/settings/registers-data/documents/types'],
    ['calendar', '/admin/settings/rules-automation/sla/calendar'],
    ['site360', '/admin/settings/rules-automation/workflow/columns'],
    ['site360-columns', '/admin/settings/rules-automation/workflow/columns'],
  ])('old /admin/settings/%s opens %s', async (old, target) => {
    at(`/admin/settings/${old}`);
    await waitFor(() => expect(probe()).toBe(target));
  });

  it.each([
    ['/admin/settings/workflow/columns', '/admin/settings/rules-automation/workflow/columns'],
    ['/admin/settings/sla/weights', '/admin/settings/rules-automation/sla/weights'],
    ['/admin/settings/registers/lists', '/admin/settings/registers-data/registers/lists'],
    ['/admin/settings/documents/types', '/admin/settings/registers-data/documents/types'],
    ['/admin/settings/data/imports', '/admin/settings/registers-data/data/imports'],
    ['/admin/settings/alerts/policy', '/admin/settings/notifications-mail/alerts/policy'],
    ['/admin/settings/mail/mailbox', '/admin/settings/notifications-mail/mail/mailbox'],
    ['/admin/settings/screens/interface', '/admin/settings/setup/screens/interface'],
    ['/admin/settings/identity', '/admin/settings/setup/identity'],
    ['/admin/settings/security/dlp', '/admin/settings/security/security/dlp'],
  ])('old tab URL %s redirects to its group URL %s', async (old, target) => {
    at(old);
    await waitFor(() => expect(probe()).toBe(target));
  });

  it('keeps the query string when an old URL redirects (Register > Manage columns link)', async () => {
    at('/admin/settings/register-columns?register=gecol');
    await waitFor(() => expect(probe()).toBe('/admin/settings/registers-data/registers/columns?register=gecol'));
    expect(await screen.findByTestId('settings-section-registers-columns')).toHaveClass('btn-accent');
  });

  it('every legacy route has a target inside a tab that exists', () => {
    for (const to of Object.values(LEGACY_SETTINGS_PATHS)) {
      const [group, tab, section] = to.split('/');
      expect(SETTINGS_GROUPS.some((g) => g.key === group), to).toBe(true);
      const def = SETTINGS_TABS.find((t) => t.key === tab);
      expect(def, to).toBeDefined();
      if (section) expect(def?.sections.some((s) => s.key === section), to).toBe(true);
      else expect(def?.sections, to).toHaveLength(0);
    }
  });

  it('a tab with sections opens its first section by default', async () => {
    at('/admin/settings/registers');
    await waitFor(() => expect(probe()).toBe('/admin/settings/registers-data/registers/columns'));
    expect(screen.getByTestId('settings-tab-registers')).toHaveClass('btn-accent');
  });

  it('W3: no SiteMaster tab; the old SiteMaster routes open Workflow > Columns', async () => {
    at('/admin/settings/site360-columns');
    expect(await screen.findByTestId('site-master-columns')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-tab-site360')).toBeNull();
    expect(screen.getByTestId('settings-tab-workflow')).toHaveClass('btn-accent');
    expect(screen.getByTestId('settings-section-workflow-columns')).toHaveClass('btn-accent');
    expect(screen.getByTestId('page-settings')).not.toHaveTextContent(/SiteMaster|SITE 360|Site 360/);
  });

  it('the Workflow tab still opens the editor first', async () => {
    at('/admin/settings/workflow');
    await waitFor(() => expect(probe()).toBe('/admin/settings/rules-automation/workflow/editor'));
  });

  it('hides the mail kinds section from a user who is not a System Admin, and keeps the Documents tab', async () => {
    await signIn('engineer');
    at('/admin/settings/documents/library');
    expect(await screen.findByTestId('settings-section-documents-types')).toBeInTheDocument();
    expect(screen.getByTestId('settings-section-documents-forms')).toBeInTheDocument();
    expect(screen.getByTestId('settings-section-documents-archive')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('settings-section-documents-mail')).toBeNull());
    expect(screen.getByTestId('settings-tab-documents')).toBeInTheDocument();
  });
});
