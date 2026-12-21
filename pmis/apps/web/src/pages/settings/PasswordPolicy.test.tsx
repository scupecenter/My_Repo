import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { PasswordPolicy } from './PasswordPolicy';

/** 9638: Settings → Security → Password policy: the admin changes the minimum length with a reason, and the public read shows the same live rules a password form uses. */
describe('Password policy settings', () => {
  it('shows the current policy and saves a longer minimum with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/m" element={<PasswordPolicy />} /></Routes>, { route: '/m' });
    expect(await screen.findByTestId('password-policy-version')).toHaveTextContent('0');
    expect(screen.getByTestId('password-policy-min')).toHaveValue(12);
    await u.clear(screen.getByTestId('password-policy-min'));
    await u.type(screen.getByTestId('password-policy-min'), '16');
    await u.click(screen.getByTestId('password-policy-save'));
    await u.type(await screen.findByTestId('password-policy-dialog-reason'), 'Tighten the minimum length');
    await u.click(screen.getByTestId('password-policy-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('password-policy-version')).toHaveTextContent('1'));
    expect(screen.getByTestId('password-policy-min')).toHaveValue(16);
  });

  it('shows the live rules to a password form', async () => {
    await signIn('pm');
    const cur = await api.get<{ min_length: number; max_length: number; expiry_days: number | null }>('/settings/password-policy');
    const pub = await api.get<{ min_length: number; max_length: number; expiry_days: number | null }>('/settings/password-policy/public');
    expect(pub.min_length).toBe(cur.min_length);
    expect(pub.max_length).toBe(cur.max_length);
    expect(pub.expiry_days).toBe(cur.expiry_days);
  });
});

describe('SEC27 full policy screen', () => {
  it('shows history, blocking, breached, forced-change and strength controls, and the exemptions section', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/m" element={<PasswordPolicy />} /></Routes>, { route: '/m' });
    expect(await screen.findByTestId('password-policy-history')).toHaveValue(5);
    expect(screen.getByTestId('password-policy-block-common')).toBeChecked();
    expect(screen.getByTestId('password-policy-block-personal')).toBeChecked();
    expect(screen.getByTestId('password-policy-breached-mode')).toHaveValue('fail_open');
    expect(screen.getByTestId('password-policy-breached-endpoint')).toHaveValue('https://api.pwnedpasswords.com/range/');
    expect(screen.getByTestId('password-policy-force-first')).toBeChecked();
    expect(screen.getByTestId('password-policy-force-reset')).toBeChecked();
    expect(screen.getByTestId('password-policy-strength')).toHaveValue(0);
    expect(await screen.findByTestId('password-exemptions-none')).toBeInTheDocument();
  });

  it('public read carries the form rules and never the endpoint', async () => {
    await signIn('pm');
    const pub = await api.get<Record<string, unknown>>('/settings/password-policy/public');
    expect(pub.history_count).toBe(5);
    expect(pub.breached_mode).toBe('fail_open');
    expect(pub).not.toHaveProperty('breached_endpoint');
    expect(pub).not.toHaveProperty('version');
  });
});
