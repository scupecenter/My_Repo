import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Lists } from './Lists';
import { OtherReminders } from './OtherReminders';
import { CustomWidgets } from './CustomWidgets';

/** Settings screens audit: screens that showed nothing on a failed read now show the shared error state. */
describe('settings screens: error states', () => {
  it('the lists screen shows an error state (not a blank table) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/list-catalogues`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<Lists />);
    await screen.findByTestId('lists-error');
  });

  it('the other-reminders card shows an error state (not vanishing) when its reads fail', async () => {
    await signIn('pm');
    server.use(
      http.get(`${API_BASE}/settings/contractor-rules`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })),
      http.get(`${API_BASE}/settings/calendar/reminder-days`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })),
    );
    renderApp(<OtherReminders />);
    await screen.findByTestId('other-reminders-loading-error');
  });

  it('the custom widgets screen shows an error state (not a blank screen) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/settings/dashboard/custom-widgets`, () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 })));
    renderApp(<CustomWidgets addOpen={false} onAddClose={() => {}} />);
    await screen.findByTestId('custom-widgets-loading-error');
  });
});
