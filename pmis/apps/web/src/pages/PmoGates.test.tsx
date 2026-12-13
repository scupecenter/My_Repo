import { fireEvent, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PmoGates, sortDecisionLog } from './PmoGates';
import type { StageGateDecision } from '@/api/stageGates';

/** PMO operator gates page over the existing stage-gate API (acceptance: gates web page + log). */
describe('PMO gates operator page', () => {
  it('loads gate state, records a Go decision with evidence and reason, and shows it in the log', async () => {
    await signIn('pm');
    renderApp(<PmoGates />, { route: '/pmo/gates' });
    expect(await screen.findByTestId('pmo-gates-page')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-gates-pick')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('pmo-gates-subject'), {
      target: { value: '00000000-0000-4000-8000-0000000000aa' },
    });
    fireEvent.click(screen.getByTestId('pmo-gates-load'));
    expect(await screen.findByTestId('pmo-gates-state')).toHaveTextContent('idea');
    for (const gate of ['idea', 'business_case', 'plan', 'execution', 'closure']) {
      expect(screen.getByTestId(`pmo-gates-gate-${gate}`)).toBeInTheDocument();
    }
    expect(await screen.findByTestId('pmo-gates-rights')).toHaveTextContent('settings admin');
    const submit = screen.getByTestId('pmo-gates-submit');
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByTestId('pmo-gates-evidence-problem_statement'));
    fireEvent.change(screen.getByTestId('pmo-gates-note'), { target: { value: 'evidence complete' } });
    await waitFor(() => expect(submit).not.toBeDisabled());
    fireEvent.click(submit);
    expect(await screen.findByText(/evidence complete/)).toBeInTheDocument();
    expect(await screen.findByText(/idea · Go/)).toBeInTheDocument();
  });

  it('orders the decision log oldest first', () => {
    const mk = (id: string, decided_at: string) => ({ id, decided_at }) as StageGateDecision;
    const sorted = sortDecisionLog([
      mk('b', '2026-12-13T10:00:00Z'), mk('a', '2026-12-12T10:00:00Z'), mk('c', '2026-12-14T10:00:00Z'),
    ]);
    expect(sorted.map((d) => d.id)).toEqual(['a', 'b', 'c']);
  });
});
