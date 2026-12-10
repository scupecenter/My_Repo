import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { LibraryDisposal } from './Disposal';

/** WH-18 (contract 0.15.1515): Library > Disposal is the read-only list of the approved documents past the retention
 * of their document type. They are hidden from the Archive and never deleted; the row links back to the Archive with due=true. */
const open = (route = '/library/disposal') => renderApp(<Routes><Route path="/library/disposal" element={<LibraryDisposal />} /></Routes>, { route });

describe('Library > Disposal', () => {
  it('lists the due documents with their retention, due date, overdue days and the deep link to the Archive', async () => {
    await signIn('pm');
    open();
    const table = await screen.findByTestId('disp-table');
    expect(within(table).getAllByTestId(/^disp-row-/)).toHaveLength(2);
    for (const link of screen.getAllByTestId(/^disp-site-/)) expect(link).toHaveAttribute('href', expect.stringMatching(/^\/sites\/.+\?tab=documents$/));
    expect(screen.getAllByTestId(/^disp-overdue-/)).toHaveLength(2);
    for (const link of screen.getAllByTestId(/^disp-open-/)) expect(link).toHaveAttribute('href', '/library/archive/A1?due=true');
    // read-only: no delete, edit or save affordance anywhere on the page
    expect(screen.queryByRole('button', { name: /delete/i })).toBeNull();
    expect(screen.queryByTestId('disp-save')).toBeNull();
  });

  it('searches across site, document number and file, and shows the empty state', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await screen.findByTestId('disp-table');
    const box = screen.getByTestId('disp-search');
    await u.type(box, 'SAR-2015-1');
    await waitFor(() => expect(screen.getAllByTestId(/^disp-row-/)).toHaveLength(1));
    await u.clear(box);
    await u.type(box, 'ZZZ-NO-MATCH');
    await waitFor(() => expect(screen.getByTestId('disp-none')).toBeInTheDocument());
  });
});
