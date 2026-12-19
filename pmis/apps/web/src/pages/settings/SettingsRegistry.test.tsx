import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Settings registry (FR-8 follow-up): read only, System Admin only. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/registry-readonly' });

describe('Settings > Data > Settings registry', () => {
  it('lists each key with its description and last change, and shows the value only on request', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('settings-registry-require_mfa')).toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-count')).toHaveTextContent(/3 of 3|3 من 3/);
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
    page();
    const search = await screen.findByTestId('settings-registry-search');
    fireEvent.change(search, { target: { value: 'require_mfa' } });
    expect(screen.getByTestId('settings-registry-require_mfa')).toBeInTheDocument();
    fireEvent.change(search, { target: { value: 'no-such-key' } });
    expect(screen.queryByTestId('settings-registry-require_mfa')).not.toBeInTheDocument();
    expect(screen.getByTestId('settings-registry-empty')).toBeInTheDocument();
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-registry')).toBeInTheDocument();
  });
});
