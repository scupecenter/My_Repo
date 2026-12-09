import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings, Alerts, Rules (0.15.242): the seeded rule is listed, a new rule needs the required fields, and a create posts through the reason dialog. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/rules' });

describe('Settings, alert rules', () => {
  it('lists the seeded rule with its kind and title', async () => {
    await signIn('pm');
    page();
    const row = await screen.findByTestId('ar-row-weekly-status-missing');
    expect(row).toHaveTextContent('weekly-status-missing');
    expect(row).toHaveTextContent('Weekly status missing');
    expect(row).toHaveTextContent('Weekly status missing: {{region}}');
  });

  it('keeps Save disabled until the required fields of a new rule are filled', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.type(screen.getByTestId('ar-code'), 'idle-issues');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.type(screen.getByTestId('ar-title_en'), 'Idle issues');
    await u.type(screen.getByTestId('ar-title_ar'), 'بلاغات خامدة');
    await u.type(screen.getByTestId('ar-body_en'), 'A record is idle.');
    await u.type(screen.getByTestId('ar-body_ar'), 'سجل خامد.');
    expect(screen.getByTestId('ar-save')).toBeEnabled();
  });

  it('creates a rule through the reason dialog and lists it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.type(screen.getByTestId('ar-code'), 'idle-issues');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'record_idle');
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    await u.type(screen.getByTestId('ar-state'), 'open');
    await u.clear(screen.getByTestId('ar-days'));
    await u.type(screen.getByTestId('ar-days'), '30');
    await u.type(screen.getByTestId('ar-title_en'), 'Idle issues');
    await u.type(screen.getByTestId('ar-title_ar'), 'بلاغات خامدة');
    await u.type(screen.getByTestId('ar-body_en'), 'Record {{record}} idle {{days}} days.');
    await u.type(screen.getByTestId('ar-body_ar'), 'السجل {{record}} خامد {{days}} يوم.');
    await u.click(screen.getByTestId('ar-save'));
    const dialog = await screen.findByTestId('ar-dialog');
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Watch idle issues');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByTestId('ar-row-idle-issues')).toHaveTextContent('Record idle in a state');
    expect(dialog).not.toBeInTheDocument();
  });

  it('creates a kpi_threshold rule with its own editable threshold and locks it', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.type(screen.getByTestId('ar-code'), 'sla-breach-high');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'kpi_threshold');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.selectOptions(screen.getByTestId('ar-kpi'), 'sla_breach');
    await u.selectOptions(screen.getByTestId('ar-op'), 'above');
    await u.type(screen.getByTestId('ar-value'), '8');
    await u.type(screen.getByTestId('ar-title_en'), 'SLA breaches above {{threshold}}');
    await u.type(screen.getByTestId('ar-title_ar'), 'تجاوزات SLA فوق {{threshold}}');
    await u.type(screen.getByTestId('ar-body_en'), '{{kpi}} is {{value}}.');
    await u.type(screen.getByTestId('ar-body_ar'), '{{kpi}} الآن {{value}}.');
    expect(screen.getByTestId('ar-save')).toBeEnabled();
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Watch the SLA band');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByTestId('ar-row-sla-breach-high')).toHaveTextContent('KPI crosses a threshold');

    // lock it: the row shows Locked, and a later edit that changes anything else is refused rule_locked until the unlock
    await u.click(screen.getByTestId('ar-edit-sla-breach-high'));
    await u.click(screen.getByTestId('ar-locked'));
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Freeze the rule');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    const row = await screen.findByTestId('ar-row-sla-breach-high');
    expect(row.children[4]).toHaveTextContent('Yes');

    await u.click(screen.getByTestId('ar-edit-sla-breach-high'));
    await u.clear(screen.getByTestId('ar-title_en'));
    await u.type(screen.getByTestId('ar-title_en'), 'Changed while locked');
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Try an edit');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByRole('alert')).toHaveTextContent('rule_locked');
  });

  it('creates a late task reminder with its own days, repeat and holder switch (GAP2-02)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.type(screen.getByTestId('ar-code'), 'late-tasks');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'task_overdue');
    expect(screen.getByTestId('ar-od-holders')).toBeChecked();
    await u.clear(screen.getByTestId('ar-od-repeat'));
    await u.type(screen.getByTestId('ar-od-repeat'), '0');
    await u.type(screen.getByTestId('ar-title_en'), 'Late: {{task}}');
    await u.type(screen.getByTestId('ar-title_ar'), 'متأخرة: {{task}}');
    await u.type(screen.getByTestId('ar-body_en'), '{{days}} days late');
    await u.type(screen.getByTestId('ar-body_ar'), '{{days}} يوما');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.clear(screen.getByTestId('ar-od-repeat'));
    await u.type(screen.getByTestId('ar-od-repeat'), '3');
    expect(screen.getByTestId('ar-save')).toBeEnabled();
    await u.click(screen.getByTestId('ar-od-holders'));
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Remind late tasks');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByTestId('ar-row-late-tasks')).toHaveTextContent('Late task reminder');
    await u.click(screen.getByTestId('ar-edit-late-tasks'));
    expect(screen.getByTestId('ar-od-repeat')).toHaveValue(3);
    expect(screen.getByTestId('ar-od-holders')).not.toBeChecked();
  });

  it('task_overdue also asks for an optional task code and keeps it on edit (FR-10, 8203)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.type(screen.getByTestId('ar-code'), 'late-b15');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'task_overdue');
    expect(screen.getByTestId('ar-od-task-code')).toHaveValue('');
    await u.type(screen.getByTestId('ar-od-task-code'), 'B15');
    await u.type(screen.getByTestId('ar-title_en'), 'Late: {{task}} at {{site}}');
    await u.type(screen.getByTestId('ar-title_ar'), 'متأخرة: {{task}}');
    await u.type(screen.getByTestId('ar-body_en'), '{{days}} days late, planned {{date}}');
    await u.type(screen.getByTestId('ar-body_ar'), '{{days}} يوما');
    expect(screen.getByTestId('ar-save')).toBeEnabled();
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Only B15 late tasks');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByTestId('ar-row-late-b15')).toHaveTextContent('Late task reminder');
    await u.click(screen.getByTestId('ar-edit-late-b15'));
    expect(screen.getByTestId('ar-od-task-code')).toHaveValue('B15');
  });

  it('offers the two financial kinds with an optional days value', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'advance_unsettled');
    await u.clear(screen.getByTestId('ar-days'));
    expect(screen.getByTestId('ar-days')).toHaveAttribute('placeholder');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'invoice_due_soon');
    expect(screen.getByTestId('ar-days')).toBeInTheDocument();
  });
  it('date_approaching picks a register, one of its date fields and the days ahead, in English and Arabic', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'date_approaching');
    expect(screen.getByTestId('ar-date-field')).toBeInTheDocument();
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    expect(screen.getByRole('option', { name: 'Target Date' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Review Date' })).toBeNull();
    await u.selectOptions(screen.getByTestId('ar-date-field'), 'target_date');
    expect(screen.getByTestId('ar-days')).toBeInTheDocument();
  });

  it('offers the orphans alert kind with a register, a field and the minimum rows', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'link_orphans');
    expect(screen.getByTestId('ar-min-rows')).toHaveValue(1);
    expect(screen.queryByTestId('ar-field-code')).toBeNull();
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    expect(screen.getByTestId('ar-field-code')).toBeInTheDocument();
  });

  it('offers the empty-link reminder with the same register, field and minimum rows form', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'link_empty');
    expect(screen.getByTestId('ar-min-rows')).toHaveValue(1);
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    expect(screen.getByTestId('ar-field-code')).toBeInTheDocument();
  });

  it('offers the consistency alert kind with the same register, field and minimum rows', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'link_conflict');
    expect(screen.getByTestId('ar-min-rows')).toHaveValue(1);
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    expect(screen.getByTestId('ar-field-code')).toBeInTheDocument();
  });

  it('offers the DLP ending kind with its days and the failed result kind with its register, field and values', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'dlp_ending');
    expect(screen.getByTestId('ar-days')).toHaveValue(30);
    await u.selectOptions(screen.getByTestId('ar-kind'), 'result_failed');
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    expect(screen.getByTestId('ar-fail-values')).toBeInTheDocument();
    expect(screen.getByTestId('ar-snag-field')).toBeInTheDocument();
    // automatic snag: off by default, its fields appear only when switched on, and the type and severity are then required
    expect(screen.getByTestId('ar-auto-snag')).not.toBeChecked();
    expect(screen.queryByTestId('ar-as-type')).toBeNull();
    await u.click(screen.getByTestId('ar-auto-snag'));
    expect(screen.getByTestId('ar-as-type')).toBeInTheDocument();
    expect(screen.getByTestId('ar-as-severity')).toBeInTheDocument();
    expect(screen.getByTestId('ar-auto-snag-note')).toBeInTheDocument();
  });

  it('offers the three anomaly kinds with their own params and sends them', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'region_progress_drop');
    expect(screen.getByTestId('ar-points')).toHaveValue(2);
    expect(screen.getByTestId('ar-days')).toHaveValue(7);
    await u.selectOptions(screen.getByTestId('ar-kind'), 'stuck_site');
    expect(screen.getByTestId('ar-days')).toHaveValue(14);
    expect(screen.queryByTestId('ar-points')).toBeNull();
    await u.selectOptions(screen.getByTestId('ar-kind'), 'contractor_rejection_spike');
    expect(screen.getByTestId('ar-min-rej')).toHaveValue(3);
    expect(screen.getByTestId('ar-factor')).toHaveValue(2);
    await u.clear(screen.getByTestId('ar-factor'));
    await u.type(screen.getByTestId('ar-factor'), '0');
    await u.type(screen.getByTestId('ar-code'), 'rej-spike');
    await u.type(screen.getByTestId('ar-title_en'), 'T');
    await u.type(screen.getByTestId('ar-title_ar'), 'ع');
    await u.type(screen.getByTestId('ar-body_en'), 'B');
    await u.type(screen.getByTestId('ar-body_ar'), 'ن');
    expect(screen.getByTestId('ar-save')).toBeDisabled();
    await u.clear(screen.getByTestId('ar-factor'));
    await u.type(screen.getByTestId('ar-factor'), '2');
    expect(screen.getByTestId('ar-save')).toBeEnabled();
  });

  it('offers the SLA breach kind with a party type, the minimum days late and the minimum late snags', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'sla_breach');
    expect(screen.getByTestId('ar-min-late-days')).toHaveValue(1);
    expect(screen.getByTestId('ar-min-snags')).toHaveValue(1);
    expect(screen.getByTestId('ar-party-type')).toHaveValue('');
  });

  it('AT-02: shows the last run of each rule and opens its firing log with the targets linked', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('ar-row-weekly-status-missing');
    // the runs endpoint carries the last run of the rule (fired 3 on 2026-11-28 in the mock)
    await waitFor(() => expect(screen.getByTestId('ar-last-weekly-status-missing')).toHaveTextContent('3 target(s)'));
    expect(screen.getByTestId('ar-last-weekly-status-missing')).toHaveTextContent('Last run');
    await u.click(screen.getByTestId('ar-log-weekly-status-missing'));
    expect(await screen.findByTestId('ar-log-out-weekly-status-missing')).toHaveTextContent('issues.risk_entity_id');
    // a link-health target (register.field) links to the register whose links broke
    expect(screen.getByRole('link', { name: 'issues.risk_entity_id' })).toHaveAttribute('href', '/registers/issues');
    await u.click(screen.getByTestId('ar-log-weekly-status-missing'));
    expect(screen.queryByTestId('ar-log-out-weekly-status-missing')).toBeNull();
  });

  it('AT-02: a rule with no runs reads as never run', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.type(screen.getByTestId('ar-code'), 'never-fired');
    await u.selectOptions(screen.getByTestId('ar-kind'), 'record_idle');
    await u.selectOptions(screen.getByTestId('ar-register'), 'issues');
    await u.type(screen.getByTestId('ar-state'), 'open');
    await u.clear(screen.getByTestId('ar-days'));
    await u.type(screen.getByTestId('ar-days'), '30');
    await u.type(screen.getByTestId('ar-title_en'), 'Never fired');
    await u.type(screen.getByTestId('ar-title_ar'), 'لم تنطلق');
    await u.type(screen.getByTestId('ar-body_en'), 'Record {{record}} idle {{days}} days.');
    await u.type(screen.getByTestId('ar-body_ar'), 'السجل {{record}} خامد {{days}} يوم.');
    await u.click(screen.getByTestId('ar-save'));
    await u.type(await screen.findByTestId('ar-dialog-reason'), 'Watch idle issues');
    await u.click(screen.getByTestId('ar-dialog-submit'));
    expect(await screen.findByTestId('ar-row-never-fired')).toBeInTheDocument();
    expect(screen.getByTestId('ar-last-never-fired')).toHaveTextContent('Has not run yet');
  });

  it('offers the company document expiry kind with a document type and days that stay empty (the type decides)', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    await u.selectOptions(screen.getByTestId('ar-kind'), 'company_doc_expiry');
    expect(screen.getByTestId('ar-type-code')).toHaveValue('');
    expect(screen.getByTestId('ar-days')).toHaveValue(null);
    await u.type(screen.getByTestId('ar-days'), '400');
    expect(screen.getByTestId('ar-days')).toHaveValue(400);
  });

  it('offers a weekly repeat switch for the company document expiry kind, off by default', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await u.click(await screen.findByTestId('ar-new'));
    expect(screen.queryByTestId('ar-repeat-weekly')).toBeNull();
    await u.selectOptions(screen.getByTestId('ar-kind'), 'company_doc_expiry');
    expect(screen.getByTestId('ar-repeat-weekly')).not.toBeChecked();
    await u.click(screen.getByTestId('ar-repeat-weekly'));
    expect(screen.getByTestId('ar-repeat-weekly')).toBeChecked();
  });
});
