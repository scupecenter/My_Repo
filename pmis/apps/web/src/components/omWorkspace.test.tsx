import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { OmWorkspacePanel } from './OmWorkspacePanel';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';
import { SiteHub } from './SiteHub';
import { settingsSectionVisible } from '@/pages/settings/settingsTabs';

describe('O&M workspace web (999744-999746)', () => {
  it('shows the Portfolio / Delivery / O&M switcher to a System Admin', async () => {
    await signIn('pm');
    renderApp(<WorkspaceSwitcher />, { route: '/dashboard?workspace=om' });
    const switcher = await screen.findByTestId('workspace-switcher');
    expect(switcher).toBeInTheDocument();
    for (const k of ['portfolio', 'program', 'project', 'delivery', 'om']) {
      expect(screen.getByTestId(`workspace-${k}`)).toHaveAttribute('href', `/dashboard?workspace=${k}`);
    }
  });

  it('renders the O&M dashboard panel with stages, customer links and hard Ask posture, and advances a site', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<OmWorkspacePanel />, { route: '/dashboard?workspace=om' });
    expect(await screen.findByTestId('om-workspace-panel')).toBeInTheDocument();
    for (const stage of ['IN_EXECUTION', 'READINESS', 'PAC', 'HYPERCARE_DLP', 'FAULT', 'CUSTOMER_SITE', 'FAC', 'RETENTION']) {
      expect(screen.getByTestId(`om-stage-${stage}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId('om-ask-posture')).toHaveTextContent('can_execute=false');
    expect(screen.getByTestId('om-customer-link-portal')).toHaveAttribute('href', '/portal');
    expect(screen.getByTestId('om-customer-link-site_hub')).toHaveAttribute('href', '/sites?layout=hub&scope=om');
    expect(screen.getByTestId('om-settings-link')).toHaveAttribute('href', '/admin/settings/screens/om-workspace');
    const before = screen.getByTestId('om-advance-next').textContent;
    await u.type(screen.getByTestId('om-reason'), 'advance in test');
    await u.click(screen.getByTestId('om-advance-submit'));
    await waitFor(() => expect(screen.getByTestId('om-advance-next').textContent).not.toBe(before));
  });

  it('puts a mobile QR button on every Site Hub row', async () => {
    await signIn('pm');
    renderApp(<SiteHub />, { route: '/sites?layout=hub&scope=om' });
    expect(await screen.findByTestId('site-hub-table', undefined, { timeout: 5000 })).toBeInTheDocument();
    const qrButtons = await screen.findAllByTestId(/^site-qr-open-/, undefined, { timeout: 5000 });
    expect(qrButtons.length).toBeGreaterThan(0);
    expect(qrButtons[0]).toHaveAccessibleName(/QR/i);
  });

  it('shows the O&M settings section by permission only', () => {
    const section = { key: 'om-workspace', permission: { module: 'admin.settings', action: 'view' } };
    expect(settingsSectionVisible(section, { is_system_admin: true })).toBe(true);
    expect(settingsSectionVisible(section, {
      effective: { grants: [{ module_key: 'admin.settings', action: 'view' }] },
    })).toBe(true);
    expect(settingsSectionVisible(section, { effective: { grants: [] } })).toBe(false);
    expect(settingsSectionVisible({ key: 'x', adminOnly: true }, {
      effective: { grants: [{ module_key: 'admin.settings', action: 'view' }] },
    })).toBe(false);
  });
});
