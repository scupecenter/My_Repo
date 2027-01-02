import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from '../Settings';

/** INT-EXEC-AUDITOR screen: settings grid, findings, reasoned save/run/action. */
describe('Integration execution auditor settings', () => {
  it('loads settings and findings, saves a threshold with a reason, runs and acknowledges', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(
      <Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/integration/auditor' },
    );
    await screen.findByTestId('integration-auditor-settings');
    expect(await screen.findByTestId('integration-auditor-rule-stuck_run')).toBeTruthy();
    expect(screen.getByTestId('integration-auditor-last-run')).toBeTruthy();
    const finding = await screen.findByTestId(
      'integration-auditor-finding-00000000-0000-4000-8000-000000000001');
    expect(finding.textContent).toContain('Finance ERP');

    const batch = screen.getByTestId('integration-auditor-batch_size').querySelector('input')!;
    await u.clear(batch);
    await u.type(batch, '300');
    await u.type(screen.getByTestId('integration-auditor-reason'), 'Wider audit batches');
    expect(screen.getByTestId('integration-auditor-save')).toBeEnabled();
    await u.click(screen.getByTestId('integration-auditor-save'));
    await screen.findByTestId('toast');

    await u.type(screen.getByTestId('integration-auditor-reason'), 'Manual audit after ERP fix');
    await u.click(screen.getByTestId('integration-auditor-run'));
    await waitFor(() => expect(screen.getByTestId('integration-auditor-reason')).toHaveValue(''));

    await u.type(screen.getByTestId('integration-auditor-reason'), 'Known ERP outage');
    await u.click(screen.getByTestId(
      'integration-auditor-finding-acknowledge-00000000-0000-4000-8000-000000000001'));
    await screen.findAllByTestId('toast');
  });
});
