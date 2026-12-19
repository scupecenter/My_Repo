import { cleanup, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';

describe('the record form hides a column by its show-if rule (UX-4)', () => {
  it('hides the column when the rule does not hold and shows it again when cleared; display only', async () => {
    await signIn('pm');
    await api.put('/registers/gecol/fields/remark/show-if', { body: { rule: { states: ['approved'] }, reason: 'Show it once approved' } });
    renderApp(<App />, { route: '/registers/gecol?record=new' });
    await screen.findByTestId('register-drawer-body');
    expect(screen.queryByTestId('reg-field-remark')).toBeNull();
    cleanup();
    await api.put('/registers/gecol/fields/remark/show-if', { body: { rule: null, reason: 'Not needed any more' } });
    renderApp(<App />, { route: '/registers/gecol?record=new' });
    expect(await screen.findByTestId('reg-field-remark')).toBeInTheDocument();
  });
});
