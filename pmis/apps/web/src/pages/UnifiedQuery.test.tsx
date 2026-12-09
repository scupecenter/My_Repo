import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { UnifiedQuery, hitsCsv } from './UnifiedQuery';

const open = (route: string) => renderApp(<Routes><Route path="/query" element={<UnifiedQuery />} /></Routes>, { route });

/** Unified query (FT2-15, 0.15.8602): the global search on a full screen with kinds, a region, paging and a CSV export. */
describe('unified query', () => {
  it('shows a hint under two characters and searches from the url text', async () => {
    await signIn('pm');
    open('/query');
    expect(await screen.findByTestId('uq-hint')).toBeInTheDocument();
    expect(await screen.findByTestId('saved-views')).toHaveAttribute('data-screen', 'unified-query');
    fireEvent.change(screen.getByTestId('uq-input'), { target: { value: 'TR-10' } });
    fireEvent.click(screen.getByTestId('uq-run'));
    expect(await screen.findByTestId('uq-group-sites')).toHaveTextContent('TR-101');
    expect(screen.getByTestId('uq-total')).toHaveTextContent('matches');
  });

  it('narrows to a kind and to a region', async () => {
    await signIn('pm');
    open('/query?q=test');
    expect(await screen.findByTestId('uq-group-sites')).toBeInTheDocument();
    expect(screen.getByTestId('uq-group-people')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('uq-kind-sites'));
    await waitFor(() => expect(screen.queryByTestId('uq-group-people')).toBeNull());
    fireEvent.change(screen.getByTestId('uq-region'), { target: { value: '5' } });
    await waitFor(() => expect(screen.queryByTestId('uq-group-sites')?.textContent ?? '').not.toContain('TR-101'));
    expect(await screen.findByTestId('uq-region-note')).toBeInTheDocument();
  });

  it('opens one kind and lists all of its hits', async () => {
    await signIn('pm');
    open('/query?q=test&types=sites');
    const all = await screen.findByTestId('uq-group-sites');
    expect(all).toHaveTextContent('Benghazi');
    expect(screen.getByTestId('uq-export')).toHaveTextContent('Export CSV (3)');
  });

  it('says so when nothing matches', async () => {
    await signIn('pm');
    open('/query?q=zzzzzz');
    expect(await screen.findByTestId('uq-empty')).toBeInTheDocument();
  });

  it('the CSV neutralises formula cells and keeps the link', () => {
    const csv = hitsCsv([{ group: 'Sites', hit: { id: '1', title: '=SUM(A1)', subtitle: 'a "b"', region_id: 1, href: '/sites/1', match_ranges: [] } }], 'https://x.test');
    expect(csv).toContain(`"'=SUM(A1)"`);
    expect(csv).toContain('"a ""b"""');
    expect(csv).toContain('https://x.test/sites/1');
  });
});
