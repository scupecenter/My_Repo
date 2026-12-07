import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { api } from '@/api/client';
import { RetentionPanel } from './RetentionPanel';

/** GAP2-18 (migration 8931): the retention panel on Settings > Data > Data reset. Prepare-only; never deletes. */
async function switchOn(on: boolean) {
  const g = await api.get<{ config: { enabled: boolean }; version: number }>('/retention/settings');
  await api.put('/retention/settings', { body: { enabled: on, reason: 'test' }, version: g.version });
}

describe('Retention panel (GAP2-18)', () => {
  it('shows the off hint while the switch is off', async () => {
    await signIn('pm');
    await switchOn(false);
    renderApp(<RetentionPanel />);
    expect(await screen.findByTestId('retention-panel')).toBeInTheDocument();
    expect(await screen.findByTestId('retention-off')).toBeInTheDocument();
    expect(screen.queryByTestId('retention-rule-form')).not.toBeInTheDocument();
  });

  it('enables, saves a rule, runs a dry-run and confirms it with the typed phrase', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    await switchOn(true);
    renderApp(<RetentionPanel />);
    expect(await screen.findByTestId('retention-rule-form')).toBeInTheDocument();
    expect(screen.getByTestId('retention-rules-empty')).toBeInTheDocument();

    // add a rule
    await u.selectOptions(screen.getByTestId('retention-rule-key'), 'incidents');
    await u.clear(screen.getByTestId('retention-rule-days'));
    await u.type(screen.getByTestId('retention-rule-days'), '365');
    await u.type(screen.getByTestId('retention-rule-en'), 'Incidents');
    await u.type(screen.getByTestId('retention-rule-ar'), 'الحوادث');
    await u.click(screen.getByTestId('retention-rule-add'));
    expect(await screen.findByTestId('retention-rule-incidents')).toBeInTheDocument();

    // dry-run: counts only, with the backup badge
    await u.type(screen.getByTestId('retention-run-reason'), 'test run');
    await u.click(screen.getByTestId('retention-dry-run'));
    expect(await screen.findByTestId('retention-latest')).toBeInTheDocument();
    expect(screen.getByTestId('retention-latest-status')).toBeInTheDocument();
    expect(screen.getByTestId('retention-backup-ok')).toBeInTheDocument();
    expect(screen.getByTestId('retention-count-incidents')).toBeInTheDocument();

    // confirm: the button needs the typed PREPARE and a reason
    await u.click(screen.getByTestId('retention-confirm-open'));
    const go = screen.getByTestId('retention-confirm-go');
    expect(go).toBeDisabled();
    await u.type(screen.getByTestId('retention-confirm-typed'), 'PREPARE');
    await u.type(screen.getByTestId('retention-confirm-reason'), 'reviewed with ops');
    expect(go).toBeEnabled();
    await u.click(go);
    const runs = await api.get<{ status: string }[]>('/retention/runs');
    expect(runs[0].status).toBe('confirmed');
  });

  it('renders RTL in Arabic', async () => {
    await signIn('pm');
    await switchOn(false);
    renderApp(<RetentionPanel />, { locale: 'ar' });
    expect(await screen.findByTestId('retention-panel')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });
});
