import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterStatePanel } from './RegisterStatePanel';

const boom = () => HttpResponse.json({ type: 'x', title: 'Server error', status: 500, code: 'internal' }, { status: 500 });

describe('Register state panel load failure', () => {
  it('announces the failed read with role=alert', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/register-state`, boom));
    renderApp(<RegisterStatePanel />);
    await waitFor(() => expect(screen.getAllByRole('alert').some((e) => e.className.includes('text-danger'))).toBe(true));
  });
});
