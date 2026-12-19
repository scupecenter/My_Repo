import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { recId } from '@/mocks/registersData';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** REG-CARD and the sticky bars on the real page (jsdom has no media queries: the narrow-screen parts are in the DOM and checked by behaviour). Stacked on registerCards.test.tsx. */
const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('register list cards and bars, behaviour', () => {
  it('every row is a card whose cells carry a label, except the row number', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement' });
    const row = await screen.findByTestId(`reg-row-${recId(1)}`);
    expect(row.className).toContain('reg-card');
    const labelled = row.querySelectorAll('[data-label]');
    expect(labelled.length).toBeGreaterThan(0);
    labelled.forEach((c) => expect((c.getAttribute('data-label') ?? '').trim()).not.toBe(''));
    expect(row.querySelector('[data-col="rowno"]')?.hasAttribute('data-label') ?? false).toBe(false);
  });

  it('the narrow select-all picks every row and a second click clears them, like the header box', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement' });
    const u = userEvent.setup();
    await screen.findByTestId(`reg-row-${recId(1)}`);
    const rows = () => screen.getAllByTestId(/^reg-select-/);
    expect(rows().some((r) => (r as HTMLInputElement).checked)).toBe(false);
    await u.click(screen.getByTestId('register-select-all-narrow'));
    await waitFor(() => expect(rows().every((r) => (r as HTMLInputElement).checked)).toBe(true));
    expect(screen.getByTestId('register-select-all')).toBeChecked();
    await u.click(screen.getByTestId('register-select-all-narrow'));
    await waitFor(() => expect(rows().some((r) => (r as HTMLInputElement).checked)).toBe(false));
  });

  it('picking one row shows the sticky bulk bar, and clearing the pick hides it', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement' });
    const u = userEvent.setup();
    expect(screen.queryByTestId('register-bulk-open')).toBeNull();
    await u.click(await screen.findByTestId(`reg-select-${recId(1)}`));
    expect(await screen.findByTestId('register-bulk-open')).toBeInTheDocument();
    await u.click(screen.getByTestId(`reg-select-${recId(1)}`));
    await waitFor(() => expect(screen.queryByTestId('register-bulk-open')).toBeNull());
  });
});
