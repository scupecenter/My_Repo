import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn, pickSelect, readSelectOptions } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Automations (I-1 stage 1, 0.15.4297, migration 4297): trigger + conditions + actions; the reused alert kinds and link triggers are read through. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/automation-flows' });

describe('Settings, automation flows', () => {
  it('shows the rule as when / then, the reused engines read through, and the preview and log', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    const card = await screen.findByTestId('am-rule-issue-approved-notify');
    expect(card).toHaveTextContent('When');
    expect(card).toHaveTextContent('notify System Admins');
    expect(card).toHaveTextContent('Off');
    expect(await screen.findByTestId('am-alert-weekly-status-missing')).toBeTruthy();
    expect(await screen.findByTestId('am-trigger-issues-risk_entity_id')).toBeTruthy();
    await u.click(screen.getByTestId('am-preview-issue-approved-notify'));
    expect(await screen.findByTestId('am-preview-out-issue-approved-notify')).toHaveTextContent('1 target(s)');
    expect(screen.getByTestId('am-preview-out-issue-approved-notify')).toHaveTextContent('ISS-1');
    await u.click(screen.getByTestId('am-log-issue-approved-notify'));
    expect(await screen.findByTestId('am-log-out-issue-approved-notify')).toHaveTextContent('state:approved:0');
  });

  it('shows five governance automations OFF with complete settings and preview', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    expect(await screen.findByTestId('am-governance')).toHaveTextContent('Governance automations');
    for (const kind of ['approval', 'duplicate', 'data_quality', 'quarantine', 'permission']) {
      expect(screen.getByTestId(`gov-kind-${kind}`)).toBeTruthy();
      expect(screen.getByTestId(`gov-${kind}.enabled`)).not.toBeChecked();
    }
    expect(screen.getByTestId('gov-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('gov-preview'));
    expect(await screen.findByTestId('gov-preview-out')).toHaveTextContent('Nothing was done');
  });

  it('99982: four OFF starter rules, cross-register wording, entry holders and version_created', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    for (const code of ['starter-late-approval', 'starter-idle-entry', 'starter-returned', 'starter-weekly-status']) {
      const card = await screen.findByTestId(`am-rule-${code}`);
      expect(card).toHaveTextContent('Off');
      expect(screen.getByTestId(`am-starter-${code}`)).toBeTruthy();
    }
    expect(screen.getByTestId('am-rule-starter-idle-entry')).toHaveTextContent('All registers');
    expect(screen.getByTestId('am-rule-starter-idle-entry')).toHaveTextContent('entry holders');
    await u.click(screen.getByTestId('am-new'));
    const kind = screen.getByTestId('am-kind');
    expect((await readSelectOptions(u, kind)).map((o) => o.value)).toContain('version_created');
    await pickSelect(u, kind, 'version_created');
    const register = screen.getByTestId('am-register');
    expect((await readSelectOptions(u, register)).map((o) => o.value)).toContain('');
    expect(register).toHaveTextContent('All registers');
  });

  it('creates a rule after a reason and shows it in the list', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('am-rule-issue-approved-notify');
    await u.click(screen.getByTestId('am-new'));
    await u.type(screen.getByTestId('am-code'), 'issue-idle-7');
    await u.type(screen.getByTestId('am-name_en'), 'Issue idle 7 days');
    await u.type(screen.getByTestId('am-name_ar'), 'مشكلة بلا حركة 7 أيام');
    await pickSelect(u, screen.getByTestId('am-kind'), 'record_idle');
    await pickSelect(u, screen.getByTestId('am-register'), 'issues');
    await u.type(screen.getByTestId('am-n-title_en'), 'Issue idle: {{record}}');
    await u.type(screen.getByTestId('am-n-title_ar'), 'مشكلة بلا حركة: {{record}}');
    await u.type(screen.getByTestId('am-n-body_en'), '{{record}} has been {{state}} for {{days}} days.');
    await u.type(screen.getByTestId('am-n-body_ar'), '{{record}} في حالة {{state}} منذ {{days}} أيام.');
    await u.click(screen.getByTestId('am-save'));
    await u.type(await screen.findByTestId('am-dialog-reason'), 'A new automation rule for idle issues.');
    await u.click(screen.getByTestId('am-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('am-rule-issue-idle-7')).toBeTruthy());
  });
});
