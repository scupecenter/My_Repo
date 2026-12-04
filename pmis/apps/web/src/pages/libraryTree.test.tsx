import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { UI_TREE_SEED } from '@/api/uiTree';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ArchiveList } from './library/Archive';

/** L-Tree batch 1: the Archive side tree filters the list (region through the unified filter, site through its own parameter)
 *  and a document-type node opens that type's list. */
const page = (doc = 'A1') => renderApp(<Routes><Route path="/library/archive/:docCode" element={<ArchiveList />} /></Routes>, { route: `/library/archive/${doc}` });

describe('the Archive side tree', () => {
  beforeEach(() => localStorage.clear());
  it('lists the document types and, under the open one, region > site with counts', async () => {
    await signIn('pm'); page();
    expect(await screen.findByTestId('lib-tree-node-d:A1')).toBeInTheDocument();
    expect(screen.getByTestId('lib-tree-node-d:A2')).toBeInTheDocument();
    // the current type opens by default; its regions come from the rows
    const regions = await screen.findAllByTestId(/^lib-tree-node-r:/);
    expect(regions.length).toBeGreaterThan(0);
    await userEvent.click(regions[0]!); // opens the region (and selects it)
    expect((await screen.findAllByTestId(/^lib-tree-node-s:/)).length).toBeGreaterThan(0);
  });
  it('a site node filters the list to that site; All clears', async () => {
    await signIn('pm'); page();
    await waitFor(() => expect(screen.getByTestId('lib-archive-count')).toHaveTextContent('8 documents'));
    const regions = await screen.findAllByTestId(/^lib-tree-node-r:/);
    await userEvent.click(regions[0]!);
    const sites = await screen.findAllByTestId(/^lib-tree-node-s:/);
    await userEvent.click(sites[0]!);
    await waitFor(() => expect(screen.getByTestId('lib-archive-count')).toHaveTextContent('1 of 1 documents'));
    await userEvent.click(screen.getByTestId('lib-tree-all'));
    await waitFor(() => expect(screen.getByTestId('lib-archive-count')).toHaveTextContent('8 documents'));
  });
  it('a region node filters through the unified filter', async () => {
    await signIn('pm'); page();
    const regions = await screen.findAllByTestId(/^lib-tree-node-r:/);
    const id = regions[0]!.getAttribute('data-testid')!;
    await userEvent.click(regions[0]!);
    await waitFor(() => expect(screen.getByTestId(id)).toHaveAttribute('aria-selected', 'true'));
    const shown = Number(screen.getByTestId('lib-archive-count').textContent?.match(/^(\d+)/)?.[1]);
    expect(shown).toBeGreaterThan(0);
    expect(shown).toBeLessThan(8);
  });
  it('stays hidden when the screen switch of Settings > Screens is off (batch 1c)', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/ui-features`, () => HttpResponse.json({ sections: { ...UI_FEATURES_SEED, tree: { ...UI_TREE_SEED, archive: false } }, version: 0 })));
    page();
    expect(await screen.findByTestId('lib-archive-count')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId('lib-tree')).toBeNull());
  });
});
