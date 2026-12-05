import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Assignments } from './Assignments';

describe('assignments: module keys that name no module (gap 33)', () => {
  it('lists stray keys with counts, read only', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/assignments/unknown-modules`, () => HttpResponse.json({ items: [{ module_key: 'sites.typo', assignments: 3, users: 2 }], total: 1 })));
    renderApp(<Assignments />);
    const box = await screen.findByTestId('assignments-unknown-modules');
    expect(box).toHaveTextContent('sites.typo');
    expect(screen.getByTestId('assignments-unknown-sites.typo')).toHaveTextContent('3');
  });

  it('shows nothing when every key names a module', async () => {
    await signIn('pm');
    renderApp(<Assignments />);
    await screen.findByTestId('page-assignments');
    expect(screen.queryByTestId('assignments-unknown-modules')).toBeNull();
  });
});
