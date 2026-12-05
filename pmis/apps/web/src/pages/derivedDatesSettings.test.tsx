import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { InterfaceSettings } from './settings/InterfaceSettings';

describe('Item 14: derived dates in Settings > Interface', () => {
  it('lists the two date rules on and the tokens off by default and saves one with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await screen.findByTestId('ui-derived-dates');
    for (const k of ['warranty_end', 'equipment_next_due']) expect(screen.getByTestId(`ui-dd-${k}`)).toBeChecked();
    expect(screen.getByTestId('ui-dd-template_tokens')).not.toBeChecked();
    expect(screen.getByTestId('ui-dd-interval')).toHaveValue(12);
    await u.click(screen.getByTestId('ui-dd-template_tokens'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Warranty end from start and months');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());
  });
});
