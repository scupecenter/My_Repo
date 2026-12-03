import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DocumentLibrary } from './DocumentLibrary';

const page = () => renderApp(<Routes><Route path="/x" element={<DocumentLibrary />} /></Routes>, { route: '/x' });

describe('Document Library: failed read of one document type', () => {
  it('opens the edit dialog with the shared error and a retry instead of nothing', async () => {
    server.use(http.get(`${API_BASE}/document-library/:id`, () => HttpResponse.json({ type: 'x', title: 'x', status: 500 }, { status: 500 })));
    await signIn('pm');
    page();
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('lib-edit-A2'));
    expect(await screen.findByTestId('doc-edit-loading-error')).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('doc-edit-loading-error-retry')).toBeInTheDocument();
  });
});
