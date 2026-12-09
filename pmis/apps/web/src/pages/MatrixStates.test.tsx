import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MatrixPage } from './Matrix';

const page = () => renderApp(<Routes><Route path="/x" element={<MatrixPage />} /></Routes>, { route: '/x' });

describe('Responsibility Matrix: failed read', () => {
  it('shows the shared error with a retry instead of an empty table', async () => {
    server.use(http.get(`${API_BASE}/matrix`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
    await signIn('pm');
    page();
    expect(await screen.findByTestId('matrix-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('matrix-loading-error-retry')).toBeInTheDocument();
  });
});
