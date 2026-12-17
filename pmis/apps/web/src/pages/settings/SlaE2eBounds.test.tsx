import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import ar from '@/i18n/ar.json';
import en from '@/i18n/en.json';
import { resetSlaE2eBounds } from '@/mocks/handlers.scenario';
import { renderApp, signIn } from '@/test/utils';
import { SlaE2eBounds } from './SlaE2eBounds';

const page = () => renderApp(<Routes><Route path="/x" element={<SlaE2eBounds />} /></Routes>, { route: '/x' });
beforeEach(() => resetSlaE2eBounds());

describe('end-to-end CW bounds panel (D40)', () => {
  it('shows the three fixed bounds', async () => {
    await signIn('pm');
    page();
    expect(await screen.findByTestId('sla-e2e-min-E2E-B1')).toHaveValue('11');
    expect(screen.getByTestId('sla-e2e-max-E2E-B1')).toHaveValue('23');
    expect(screen.getByTestId('sla-e2e-min-E2E-B2')).toHaveValue('22');
    expect(screen.getByTestId('sla-e2e-max-E2E-B2')).toHaveValue('38');
    expect(screen.getByTestId('sla-e2e-min-E2E-B3')).toHaveValue('38');
    expect(screen.getByTestId('sla-e2e-max-E2E-B3')).toHaveValue('62');
    expect(screen.queryByText(/E2E-B5/)).not.toBeInTheDocument();
  });

  it('blocks a minimum above the maximum and saves a change with a reason', async () => {
    await signIn('pm');
    page();
    const min = await screen.findByTestId('sla-e2e-min-E2E-B1');
    await userEvent.type(screen.getByTestId('sla-e2e-reason'), 'owner review');
    await userEvent.clear(min);
    await userEvent.type(min, '30');
    expect(screen.getByTestId('sla-e2e-save')).toBeDisabled();
    await userEvent.clear(min);
    await userEvent.type(min, '12');
    expect(screen.getByTestId('sla-e2e-save')).toBeEnabled();
    await userEvent.click(screen.getByTestId('sla-e2e-save'));
    await waitFor(() => expect(screen.getByTestId('sla-e2e-min-E2E-B1')).toHaveValue('12'));
  });

  it('has Arabic text for every key', () => {
    for (const k of Object.keys(en.slaE2e)) expect((ar.slaE2e as Record<string, string>)[k]).toBeTruthy();
  });
});
