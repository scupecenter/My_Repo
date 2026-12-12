import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { DeriveRulesScreen } from './DeriveRules';

describe('derive rules, store mode (4217)', () => {
  it('a rule is shown by default; choosing store asks for the target field before it can be saved', async () => {
    await signIn('pm');
    renderApp(<DeriveRulesScreen />);
    expect(await screen.findByTestId('derive-rule-0')).toBeInTheDocument();
    expect(screen.getByTestId('derive-mode-0')).toHaveValue('show');
    expect(screen.queryByTestId('derive-target-field-0')).toBeNull();
    await userEvent.selectOptions(screen.getByTestId('derive-mode-0'), 'store');
    expect(screen.getByTestId('derive-target-field-0')).toBeInTheDocument();
    expect(screen.getByTestId('derive-save')).toBeDisabled();
    const sel = screen.getByTestId('derive-target-field-0');
    const opt = within(sel).getAllByRole('option').find((o) => (o as HTMLOptionElement).value !== '') as HTMLOptionElement;
    await userEvent.selectOptions(sel, opt.value);
    expect(screen.getByTestId('derive-save')).toBeEnabled();
    await userEvent.click(screen.getByTestId('derive-save'));
    const dlg = await screen.findByTestId('derive-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Store the contractor');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('derive-dialog')).not.toBeInTheDocument());
    const saved = await api.get<{ rules: { mode?: string; target_field?: string | null }[] }>('/settings/derive-rules');
    expect(saved.rules[0]).toMatchObject({ mode: 'store', target_field: opt.value });
  });
});
