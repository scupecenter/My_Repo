import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { Warehouse } from './Warehouse';
import { renderApp, signIn } from '@/test/utils';

// Warehouse > Stocktake (GAP2-12): the count is typed next to the book quantity; the rows that differ become one signed adjustment document with a
// reason, sent through the existing movement door for approval. Nothing is written before the post.
const show = () => renderApp(<Routes><Route path="/warehouse" element={<Warehouse />} /></Routes>, { route: '/warehouse?tab=stocktake' });

describe('Warehouse stocktake (GAP2-12)', () => {
  it('counts, shows the variance and posts one signed adjustment with a reason', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    const panel = await screen.findByTestId('wh-stocktake');
    // book quantities of the seeded stock
    expect(await within(panel).findByTestId('wh-st-book-ANT-900')).toHaveTextContent('40');
    expect(within(panel).getByTestId('wh-st-book-RRU-3')).toHaveTextContent('3');
    // the post stays off while nothing differs
    expect(within(panel).getByTestId('wh-st-post')).toBeDisabled();
    // count two rows: one shortage, one surplus, one row unchanged
    await u.type(within(panel).getByTestId('wh-st-count-ANT-900'), '35');
    await u.type(within(panel).getByTestId('wh-st-count-CBL-FEED'), '1200');
    await u.type(within(panel).getByTestId('wh-st-count-RRU-3'), '5');
    expect(within(panel).getByTestId('wh-st-var-ANT-900')).toHaveTextContent('-5');
    expect(within(panel).getByTestId('wh-st-var-RRU-3')).toHaveTextContent('+2');
    expect(within(panel).getByTestId('wh-st-summary')).toHaveTextContent('2');
    // a reason is required
    expect(within(panel).getByTestId('wh-st-post')).toBeDisabled();
    await u.type(within(panel).getByTestId('wh-st-reason'), 'Annual count December');
    const post = within(panel).getByTestId('wh-st-post');
    await waitFor(() => expect(post).toBeEnabled());
    await u.click(post);
    // the adjustment went to the approval queue; the count clears
    await screen.findByText(/ADJ-WH-2026-/);
    await waitFor(() => expect(within(panel).getByTestId('wh-st-count-ANT-900')).toHaveValue(''));
    // the pending adjustment is a register record now (the Movements tab lists DN / RN only, by design)
    const { api } = await import('@/api/client');
    const mv = await api.get<{ items: { doc_no: string; record_type: string; status: string; lines: { item_id: string; qty: number }[] }[] }>('/warehouse/movements', { query: { limit: 200 } });
    const adj = mv.items.find((x) => x.record_type === 'adj');
    expect(adj?.status).toBe('pending');
    expect(adj?.lines.map((l) => l.qty).sort((a, b) => a - b)).toEqual([-5, 2]);
  });

  it('rejects a count that is not a number and never posts it', async () => {
    await signIn('pm');
    show();
    const u = userEvent.setup();
    const panel = await screen.findByTestId('wh-stocktake');
    await u.type(await within(panel).findByTestId('wh-st-count-ANT-900'), 'abc');
    expect(within(panel).getByTestId('wh-st-var-ANT-900')).toHaveTextContent('Not a number');
    await u.type(within(panel).getByTestId('wh-st-reason'), 'Annual count December');
    expect(within(panel).getByTestId('wh-st-post')).toBeDisabled();
  });
});
