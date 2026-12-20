import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegItems } from '@/mocks/handlers.settings';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/**
 * Settings registry screens (9642): the three once screen-less keys on their admin cards and the
 * dedicated registry screen, all reading GET /settings/registry and writing through the one write door
 * with a reason. Defaults are off/safe and unchanged until an admin saves.
 */
const page = (route: string) =>
  renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

beforeEach(() => resetRegItems());

describe('Settings registry screen', () => {
  it('lists the declared keys, searches, and edits a layer with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/data/registry');
    expect(await screen.findByTestId('settings-registry')).toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-row-require_mfa')).toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-completeness')).toBeInTheDocument();

    await u.type(screen.getByTestId('settings-registry-search'), 'cooldown');
    expect(screen.getByTestId('settings-registry-row-notify_admins.cooldown_minutes')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-registry-row-require_mfa')).not.toBeInTheDocument();

    await u.click(screen.getByTestId('settings-registry-edit-notify_admins.cooldown_minutes'));
    const value = await screen.findByTestId('settings-registry-dialog-value');
    await u.clear(value);
    await u.type(value, '90');
    await u.type(screen.getByTestId('settings-registry-dialog-reason'), 'Longer cooldown');
    await u.click(screen.getByTestId('settings-registry-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('settings-registry-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('settings-registry-row-notify_admins.cooldown_minutes')).toHaveTextContent('90');
  });

  it('shows a short notice, not the data, to someone who is not a System Admin', async () => {
    await signIn('engineer');
    page('/admin/settings/data/registry');
    expect(await screen.findByTestId('settings-registry-readonly')).toBeInTheDocument();
    expect(screen.queryByTestId('settings-registry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settings-registry-search')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settings-registry-row-require_mfa')).not.toBeInTheDocument();
    expect(screen.queryByTestId('settings-registry-completeness')).not.toBeInTheDocument();
  });
});

describe('Registry key cards', () => {
  it('require_mfa card is off by default and saves with confirmation and a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/security/passkeys');
    expect(await screen.findByTestId('require-mfa')).toBeInTheDocument();
    expect(screen.getByTestId('require-mfa-enabled')).not.toBeChecked();
    expect(screen.getByTestId('require-mfa-save')).toBeDisabled();
    await u.click(screen.getByTestId('require-mfa-enabled'));
    await u.click(screen.getByTestId('require-mfa-save'));
    await u.type(await screen.findByTestId('require-mfa-dialog-reason'), 'IT enables MFA');
    await u.click(screen.getByTestId('require-mfa-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('require-mfa-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('require-mfa-enabled')).toBeChecked();
  });

  it('cooldown card validates 1 to 1440 and saves', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/alerts/policy');
    expect(await screen.findByTestId('notify-admins-cooldown')).toBeInTheDocument();
    const input = screen.getByTestId('notify-admins-cooldown-minutes');
    expect(input).toHaveValue(60);
    await u.clear(input);
    await u.type(input, '2000');
    expect(screen.getByTestId('notify-admins-cooldown-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('notify-admins-cooldown-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, '30');
    await u.click(screen.getByTestId('notify-admins-cooldown-save'));
    await u.type(await screen.findByTestId('notify-admins-cooldown-dialog-reason'), 'Shorter cooldown');
    await u.click(screen.getByTestId('notify-admins-cooldown-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('notify-admins-cooldown-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('notify-admins-cooldown-minutes')).toHaveValue(30);
  });

  it('master order status card shows the safe defaults and saves', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    page('/admin/settings/data/imports');
    expect(await screen.findByTestId('master-order-status')).toBeInTheDocument();
    expect(screen.getByTestId('master-order-status-open')).toHaveValue('Active');
    expect(screen.getByTestId('master-order-status-completed')).toHaveValue('Completed');
    expect(screen.getByTestId('master-order-status-field')).toHaveValue('');
    await u.type(screen.getByTestId('master-order-status-field'), 'delivery_date');
    await u.click(screen.getByTestId('master-order-status-save'));
    await u.type(await screen.findByTestId('master-order-status-dialog-reason'), 'Delivery completes the order');
    await u.click(screen.getByTestId('master-order-status-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('master-order-status-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('master-order-status-field')).toHaveValue('delivery_date');
  });
});

describe('Settings > Data > Settings registry (read-only list)', () => {
  it('lists each key with its description and last change, and shows the value only on request', async () => {
    await signIn('pm');
    page('/admin/settings/data/registry-readonly');
    expect(await screen.findByTestId('settings-registry-require_mfa')).toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-count')).toHaveTextContent(/(\d+) of \1|(\d+) من \2/);
    expect(screen.queryByTestId('settings-registry-value-require_mfa')).not.toBeInTheDocument();
    const toggle = screen.getByTestId('settings-registry-toggle-require_mfa');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByTestId('settings-registry-value-require_mfa')).toHaveTextContent('false');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('settings-registry-value-require_mfa')).not.toBeInTheDocument();
  });

  it('filters by key or description and reports the empty state', async () => {
    await signIn('pm');
    page('/admin/settings/data/registry-readonly');
    const search = await screen.findByTestId('settings-registry-search');
    fireEvent.change(search, { target: { value: 'require_mfa' } });
    expect(screen.getByTestId('settings-registry-require_mfa')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'no-such-key' } });
    expect(screen.queryByTestId('settings-registry-require_mfa')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-empty')).toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    page('/admin/settings/data');
    expect(await screen.findByTestId('settings-section-data-registry')).toBeInTheDocument();
  });
});
