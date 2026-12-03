import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Departments } from './Departments';
import { OnlineNow } from './OnlineNow';
import { SecurityLog } from './SecurityLog';
import { Delegation } from './Delegation';
import { Assignments } from './Assignments';
import { CustomRegistersHub } from './CustomRegistersHub';
import { MyLabels } from './MyLabels';

const boom = () => HttpResponse.json({ code: 'boom', message: 'down' }, { status: 500 });

/** Main pages audit: every list shows its loading and error state instead of a blank table. */
describe('main pages: error states', () => {
  it('departments', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/departments`, boom));
    renderApp(<Departments />);
    await screen.findByTestId('dept-loading-error');
  });
  it('online now', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/sessions/active`, boom));
    renderApp(<OnlineNow />);
    await screen.findByTestId('online-loading-error');
  });
  it('security log', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/security-log`, boom));
    renderApp(<SecurityLog />);
    await screen.findByTestId('seclog-loading-error');
  });
  it('delegations', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/delegations`, boom));
    renderApp(<Delegation />);
    await screen.findByTestId('deleg-loading-error');
  });
  it('assignments', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/assignments`, boom));
    renderApp(<Assignments />);
    await screen.findByTestId('assignments-loading-error');
  });
  it('custom registers hub shows an error (not the empty state) when the read fails', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers`, boom));
    renderApp(<CustomRegistersHub />);
    await screen.findByTestId('custreg-hub-error');
  });
  it('my labels', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/labels`, boom));
    renderApp(<MyLabels />);
    await screen.findByTestId('labels-loading-error');
  });
});
