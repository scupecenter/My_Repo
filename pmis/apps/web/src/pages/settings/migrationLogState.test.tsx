import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MigrationLog } from './WorkflowStructure';

// The migration log of Settings > Workflow used to return null on a failed read, so an error hid the section without a
// word. Now a failure shows the shared error state with a retry; an empty log still hides the section.
const page = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });

describe('Migration log states', () => {
  it('a failed read shows the error state with a retry instead of vanishing', async () => {
    server.use(http.get(`${API_BASE}/workflow/site-migrations`, () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    await signIn('pm');
    page(<MigrationLog />);
    expect(await screen.findByTestId('wfe-migrations-loading-error')).toBeInTheDocument();
    expect(screen.getByTestId('wfe-migrations-loading-error-retry')).toBeInTheDocument();
  });
  it('no migrations yet keeps the section hidden', async () => {
    server.use(http.get(`${API_BASE}/workflow/site-migrations`, () => HttpResponse.json({ items: [] })));
    await signIn('pm');
    page(<MigrationLog />);
    await new Promise((r) => setTimeout(r, 300));
    expect(screen.queryByTestId('wfe-migrations')).toBeNull();
  });
});
