import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { CustomRegisters } from './CustomRegisters';
import { ForecastMethod } from './ForecastMethod';

/** DS-12 rollout batch 1: the Settings rows use the one Field wrapper, so each label names its control, and an empty list uses the shared empty state. */
describe('DS-12 Field on Settings screens', () => {
  it('Forecast method: the label of the method row is linked to its select', async () => {
    await signIn('pm');
    renderApp(<ForecastMethod />);
    const input = await screen.findByLabelText('Method');
    expect(input.tagName).toBe('SELECT');
    expect(input.getAttribute('id')).toBeTruthy();
  });

  it('Custom registers: the empty state is shown with its test id', async () => {
    await signIn('pm');
    renderApp(<CustomRegisters />);
    expect(await screen.findByTestId('custreg-empty')).toBeInTheDocument();
  });
});
