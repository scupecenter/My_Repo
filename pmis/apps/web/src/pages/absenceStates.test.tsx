import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Absence } from './Absence';

const boom = () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 });

/** Absence screen audit: the alert lists and the absences list show their loading/error state. */
describe('absence screen: states', () => {
  it('the reassignment alert lists show an error state (not a blank list) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/reassignments/alerts`, boom));
    renderApp(<Absence />);
    await screen.findByTestId('alerts-loading-error-absent');
  });

  it('the absences list shows an error state when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/absences`, boom));
    renderApp(<Absence />);
    await screen.findByTestId('absence-loading-error');
  });
});
