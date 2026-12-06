import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SecurityLogPage } from './SecurityLogPage';

const app = (route: string) => renderApp(<Routes><Route path="/admin/security-log" element={<SecurityLogPage />} /></Routes>, { route });

describe('Security log and alerts are one page with two tabs (FINAL-N2a item 2)', () => {
  it('an admin gets both tabs; the alerts tab opens from the address and by click', async () => {
    await signIn('pm');
    app('/admin/security-log?tab=alerts');
    expect(await screen.findByTestId('page-security-alerts')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('security-tab-log'));
    expect(await screen.findByTestId('security-tab-alerts')).toHaveAttribute('aria-selected', 'false');
    expect(screen.queryByTestId('page-security-alerts')).toBeNull();
  });
  it('an auditor sees the log only, no tabs, and the alerts address falls back to the log', async () => {
    await signIn('auditor');
    app('/admin/security-log?tab=alerts');
    expect(await screen.findByTestId('page-security-tabs')).toBeInTheDocument();
    expect(screen.queryByTestId('security-tab-alerts')).toBeNull();
    expect(screen.queryByTestId('page-security-alerts')).toBeNull();
  });
});
