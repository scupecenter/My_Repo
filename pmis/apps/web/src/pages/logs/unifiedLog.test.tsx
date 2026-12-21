import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { UnifiedLog } from './UnifiedLog';

/** SEC27-07 unified security+audit log page: one stream, severity filter, sealed export + verify, read-only. */
describe('Unified security + audit log', () => {
  it('shows both sources with severity, filters, exports sealed and verifies', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/logs/unified" element={<UnifiedLog />} /></Routes>, { route: '/admin/logs/unified' });
    expect(await screen.findByTestId('page-unified-log')).toBeInTheDocument();
    expect(screen.getByTestId('unilog-readonly')).toBeInTheDocument();
    expect(await screen.findByTestId('unilog-item-security-71')).toBeInTheDocument();
    expect(screen.getByTestId('unilog-sev-security-71')).toHaveTextContent('high');
    await u.selectOptions(screen.getByTestId('unilog-severity'), 'critical');
    await u.click(screen.getByTestId('unilog-apply'));
    expect(await screen.findByTestId('unilog-empty')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('unilog-severity'), '');
    await u.click(screen.getByTestId('unilog-apply'));
    expect(await screen.findByTestId('unilog-item-security-71')).toBeInTheDocument();
    await u.click(screen.getByTestId('unilog-export'));
    expect(await screen.findByTestId('unilog-seal')).toBeInTheDocument();
    await u.click(screen.getByTestId('unilog-verify'));
    await waitFor(() => expect(screen.getByTestId('unilog-verify-result')).toHaveTextContent(/valid|صحيح/));
  });
});
