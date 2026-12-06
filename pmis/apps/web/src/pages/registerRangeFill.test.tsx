import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;
const COL = '[data-col="f:pr_no"]';
const entryRow = () => document.querySelector('[data-state="entry"]') as HTMLElement | null;
const topRow = () => entryRow()?.previousElementSibling as HTMLElement | null;

/** XL-4 c3: fill down copies the top cell of the selected range into the editable rows below, through the one-cell save. */
describe('register grid fill down', () => {
  it('copies the top cell text into the entry row below it and counts what was saved', async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/procurement' });
    await waitFor(() => { if (!entryRow() || !topRow()?.querySelector(COL)) throw new Error('rows not ready'); }, { timeout: 5000 });
    const topText = topRow()!.querySelector(COL)!.textContent ?? '';
    expect(topText).not.toBe('');
    fireEvent.mouseDown(topRow()!.querySelector(COL)!, { button: 0 });
    await waitFor(() => expect(topRow()!.querySelector(COL)!.getAttribute('data-selected')).toBe('true'));
    fireEvent.mouseDown(entryRow()!.querySelector(COL)!, { button: 0, shiftKey: true });
    fireEvent.click(await screen.findByTestId('reg-range-fill'));
    await waitFor(() => expect(screen.getByTestId('reg-range-note')).toHaveTextContent(/1 cells? saved, 0 skipped/));
    await waitFor(() => expect(entryRow()!.querySelector(COL)!.textContent).toBe(topText));
  }, 20_000);
});
