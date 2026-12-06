import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from '../Register';
import { SettingsRoutes } from './Settings';

/** FT2-10 (8610): the form builder in Settings > Register columns > Form, and the register form that follows the design it saves. */
describe('Form builder', () => {
  it('designs the form with a live preview, saves it with a reason, and the register form follows it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol&tab=form' });
    await screen.findByTestId('page-register-form');
    expect(screen.getByTestId('regcols-tab-form')).toHaveAttribute('aria-selected', 'true');

    // a column shown only when the survey date is filled
    await u.click(await screen.findByTestId('regform-field-layout_received'));
    await u.click(screen.getByTestId('regform-show-add'));
    await u.selectOptions(screen.getByTestId('regform-show-field-0'), 'survey_date');
    expect(screen.getByTestId('regform-chip-show-layout_received')).toBeInTheDocument();
    expect(screen.queryByTestId('regform-pv-layout_received')).toBeNull();
    await u.type(await screen.findByTestId('regform-try-survey_date'), '2026-01-05');
    expect(await screen.findByTestId('regform-pv-layout_received')).toBeInTheDocument();

    // a column that becomes required when the power-on date is filled
    await u.click(screen.getByTestId('regform-field-meter_no'));
    await u.click(screen.getByTestId('regform-required-add'));
    await u.selectOptions(screen.getByTestId('regform-required-field-0'), 'power_on_date');
    expect(screen.queryByTestId('regform-pv-req-meter_no')).toBeNull();
    await u.type(await screen.findByTestId('regform-try-power_on_date'), '2026-02-01');
    expect(await screen.findByTestId('regform-pv-req-meter_no')).toBeInTheDocument();

    // a help line and the width
    await u.click(screen.getByTestId('regform-field-remark'));
    await u.type(screen.getByTestId('regform-help-en'), 'Free note');
    await u.selectOptions(screen.getByTestId('regform-width'), 'full');
    expect(within(screen.getByTestId('regform-preview')).getByTestId('regform-pv-help-remark')).toHaveTextContent('Free note');
    await u.click(screen.getByTestId('regform-phone'));
    expect(screen.getByTestId('regform-frame')).toHaveAttribute('data-size', 'phone');

    // a column cannot read itself or be hidden when required
    await u.click(screen.getByTestId('regform-field-pr_no'));
    expect(screen.getByTestId('regform-show-locked')).toBeInTheDocument();

    expect(screen.getByTestId('regform-count')).toHaveTextContent('3');
    await u.click(screen.getByTestId('regform-save'));
    await u.type(await screen.findByTestId('regform-dialog-reason'), 'Ask for the meter once power is on');
    await u.click(screen.getByTestId('regform-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('regform-count')).toBeNull());
    unmount();

    // the register form now follows the design
    renderApp(<Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>, { route: '/registers/gecol?record=new' });
    expect(await screen.findByTestId('reg-field-remark')).toBeInTheDocument();
    expect(screen.getByTestId('reg-help-remark')).toHaveTextContent('Free note');
    expect(screen.queryByTestId('reg-field-layout_received')).toBeNull();
    expect(within(screen.getByTestId('reg-cell-meter_no')).queryByTestId('required-mark')).toBeNull();
    await u.type(screen.getByTestId('reg-field-survey_date'), '2026-01-05');
    expect(await screen.findByTestId('reg-field-layout_received')).toBeInTheDocument();
    await u.type(screen.getByTestId('reg-field-power_on_date'), '2026-02-01');
    await waitFor(() => expect(within(screen.getByTestId('reg-cell-meter_no')).getByTestId('required-mark')).toBeInTheDocument());
  });

  it('does not save a condition that has no value to compare with', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/columns?register=gecol&tab=form' });
    await u.click(await screen.findByTestId('regform-field-contractor'));
    await u.click(screen.getByTestId('regform-show-add'));
    await u.selectOptions(screen.getByTestId('regform-show-op-0'), 'eq');
    expect(await screen.findByTestId('regform-problem')).toBeInTheDocument();
    expect(screen.getByTestId('regform-save')).toBeDisabled();
  });
});
