import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { DefaultViewsSection } from './DefaultViewsSection';
import { CalendarFeedSection } from './CalendarFeedSection';

const boom = () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 });

/** Profile panels audit: default views and the calendar feed show their loading/error state. */
describe('profile panels: states', () => {
  it('default views shows an error state (not "none") when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/default-views`, boom));
    renderApp(<DefaultViewsSection />);
    await screen.findByTestId('dv-loading-error');
  });

  it('the calendar feed card shows an error state (not hidden controls) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/calendar-feed`, boom));
    renderApp(<CalendarFeedSection />);
    await screen.findByTestId('calfeed-loading-error');
  });
});
