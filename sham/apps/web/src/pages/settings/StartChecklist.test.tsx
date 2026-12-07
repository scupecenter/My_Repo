import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StartChecklist } from './StartChecklist';

describe('Settings, Data: project start checklist', () => {
  it('shows each step with its state and a link to the owning screen', async () => {
    await signIn('pm');
    renderApp(<StartChecklist />, { route: '/' });
    expect(await screen.findByTestId('sc-progress')).toHaveTextContent('2');
    expect(screen.getByTestId('sc-state-calendar')).toBeInTheDocument();
    expect(screen.getByTestId('sc-open-sla_rules')).toHaveAttribute('href', '/admin/settings/sla/rules');
  });
});
