import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

/** FINAL-U3 batch 3: the snags list exports its visible rows through the shared export control; with one format the CSV button keeps its test id. */
const SITE = siteIdOf(3);
beforeEach(() => resetQcMocks());

describe('Site snags export (FINAL-U3 batch 3)', () => {
  it('shows the CSV export through the shared export control', async () => {
    await signIn('engineer');
    renderApp(<Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>, { route: `/sites/${SITE}?tab=snags` });
    const btn = await screen.findByTestId('site-snags-export');
    expect(btn.tagName).toBe('BUTTON');
    expect(screen.queryByTestId('site-snags-export-menu')).toBeNull();
  });
});
