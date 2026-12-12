import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** PMO-03 (migration 9795): stage gates settings card in Advanced operations. */
describe('Stage gates settings', () => {
  it('shows the live type, the five gates and the ladder, and saves the maturity target', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>,
      { route: '/admin/settings/workflow/advanced-ops' });
    expect(await screen.findByTestId('stage-gates-settings')).toBeInTheDocument();
    expect(screen.getByTestId('stage-gates-type')).toHaveTextContent('Controlling');
    for (const gate of ['idea', 'business_case', 'plan', 'execution', 'closure']) {
      expect(screen.getByTestId(`stage-gates-gate-${gate}`)).toBeInTheDocument();
    }
    for (let level = 1; level <= 5; level++) {
      expect(screen.getByTestId(`stage-gates-level-${level}`)).toBeInTheDocument();
    }
    const target = screen.getByTestId('stage-gates-target') as HTMLInputElement;
    expect(target.value).toBe('3');
    expect(screen.getByTestId('stage-gates-level-3')).toHaveTextContent('Target');
    const save = screen.getByTestId('stage-gates-save');
    expect(save).toBeDisabled();
    fireEvent.change(target, { target: { value: '4' } });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    expect(await screen.findByTestId('stage-gates-dialog')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('stage-gates-dialog-reason'), { target: { value: 'raise the bar' } });
    fireEvent.click(screen.getByTestId('stage-gates-dialog-submit'));
    expect(await screen.findByTestId('stage-gates-target')).toHaveValue(4);
    expect(screen.getByTestId('stage-gates-level-4')).toHaveTextContent('Target');
  });
});
