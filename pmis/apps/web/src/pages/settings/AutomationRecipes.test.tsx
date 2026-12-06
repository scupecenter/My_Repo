import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** 0.15.4240 (migration 4240, I-1): the automation builder — trigger -> action recipes. */
describe('Automation recipes (0.15.4240)', () => {
  it('builds a recipe that starts switched off, then shows the dry run without writing', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/recipes' });
    await screen.findByTestId('automation-recipes');
    expect(screen.getByTestId('ar-empty')).toBeInTheDocument();
    await u.type(screen.getByTestId('ar-name'), 'Stamp invoices');
    await u.selectOptions(screen.getByTestId('ar-register'), 'invoices');
    await u.selectOptions(screen.getByTestId('ar-trigger'), 'field_changed');
    await u.selectOptions(await screen.findByTestId('ar-trigger-field'), 'due_date');
    await u.selectOptions(screen.getByTestId('ar-action-kind'), 'set_field');
    await u.selectOptions(screen.getByTestId('ar-set-field'), 'remark');
    await u.type(screen.getByTestId('ar-set-value'), 'auto');
    await u.click(screen.getByTestId('ar-add-action'));
    expect(screen.getByTestId('ar-action-0')).toHaveTextContent('set_field remark = auto');
    expect(screen.getByTestId('ar-add')).toBeDisabled();
    await u.type(screen.getByTestId('ar-reason'), 'stamp late invoices');
    await u.click(screen.getByTestId('ar-add'));
    const row = await screen.findByTestId(/^ar-row-/);
    expect(row).toHaveTextContent('Stamp invoices');
    const box = row.querySelector('input[type="checkbox"]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    await u.click(row.querySelector('[data-testid^="ar-preview-"]') as HTMLElement);
    expect(await screen.findByTestId(/^ar-preview-result-/)).toHaveTextContent('1');
  }, 30_000);

  it('has English and Arabic wording', () => {
    for (const k of ['title', 'intro', 'empty', 'add', 'dry_run', 'phase2_note']) {
      expect((en.automationRecipes as Record<string, string>)[k]).toBeTruthy();
      expect((ar.automationRecipes as Record<string, string>)[k]).toBeTruthy();
    }
  });
});
