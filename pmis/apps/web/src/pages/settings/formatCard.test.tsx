import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { InterfaceSettings } from './InterfaceSettings';
import { renderApp, signIn } from '@/test/utils';

describe('Interface settings: numbers and dates card (N-012, N-060)', () => {
  it('shows the two choices with the defaults', async () => {
    await signIn('pm');
    renderApp(<InterfaceSettings />);
    expect(await screen.findByTestId('ui-format-digits')).toHaveValue('latn');
    expect(screen.getByTestId('ui-format-date')).toHaveValue('medium');
  });
});
