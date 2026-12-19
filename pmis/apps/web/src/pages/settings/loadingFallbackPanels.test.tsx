import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { CustomWidgets } from './CustomWidgets';
import { FinanceReadersPanel } from './FinanceReadersPanel';
import { OtherReminders } from './OtherReminders';
import { TargetPolicyPanel } from './TargetPolicyPanel';

// The four Settings cards of the loading-state follow-up (#2684): a failed query shows the shared error fallback with a
// retry, where the card used to render nothing at all. Each test breaks the card's GET and expects the fallback test id.
const page = (el: React.ReactElement) => renderApp(<Routes><Route path="/x" element={el} /></Routes>, { route: '/x' });

describe('Settings cards: error fallback instead of a blank gap', () => {
  it('Finance readers', async () => {
    server.use(http.get(`${API_BASE}/settings/dashboard-finance-readers`, () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    await signIn('pm');
    page(<FinanceReadersPanel />);
    expect(await screen.findByTestId('finreaders-loading-error')).toBeInTheDocument();
  });
  it('Other reminders (both queries fail)', async () => {
    server.use(
      http.get(`${API_BASE}/settings/contractor-rules`, () => HttpResponse.json({ error: 'x' }, { status: 500 })),
      http.get(`${API_BASE}/settings/calendar/reminder-days`, () => HttpResponse.json({ error: 'x' }, { status: 500 })),
    );
    await signIn('pm');
    page(<OtherReminders />);
    expect(await screen.findByTestId('otherrem-loading-error')).toBeInTheDocument();
  });
  it('Custom widgets', async () => {
    server.use(http.get(`${API_BASE}/settings/dashboard/custom-widgets`, () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    await signIn('pm');
    page(<CustomWidgets addOpen={false} onAddClose={() => {}} />);
    expect(await screen.findByTestId('cwidgets-loading-error')).toBeInTheDocument();
  });
  it('Target policy', async () => {
    server.use(http.get(`${API_BASE}/settings/dashboard-target-policy`, () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    await signIn('pm');
    page(<TargetPolicyPanel />);
    expect(await screen.findByTestId('tpol-loading-error')).toBeInTheDocument();
  });
});
