import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Jobs } from './Jobs';

/** AUTO-ACT-SMTP-VAPID-JOBS (contract 0.15.9496): the one Jobs screen works out of the existing configuration only. */
const pushMocks = (prov: unknown = { webpush: { enabled: false }, firebase: { registered: false, project_id: null }, supabase: { registered: false, url: null } }) =>
  server.use(
    http.get(`${API_BASE}/admin/web-push`, () => HttpResponse.json({ enabled: false, subscriptions: 0, users: 0, last_pushed_at: null })),
    http.get(`${API_BASE}/admin/push-providers`, () => HttpResponse.json(prov as Record<string, unknown>)),
  );
const open = (locale: 'en' | 'ar' = 'en') => renderApp(<Routes><Route path="/admin/jobs" element={<Jobs />} /></Routes>, { route: '/admin/jobs', locale });

describe('Jobs (the one jobs screen)', () => {
  it('shows the scheduler, the registry, mail and the push registrations from the existing configuration', async () => {
    pushMocks();
    await signIn('pm');
    open();
    expect(await screen.findByTestId('page-jobs')).toBeInTheDocument();
    expect(await screen.findByTestId('jobs-run')).toBeInTheDocument();
    expect(await screen.findByTestId('job-registry')).toBeInTheDocument();
    const mail = await screen.findByTestId('jobs-mail');
    expect(mail).toBeInTheDocument();
    expect(await screen.findByTestId('jobs-mail-retrying')).toBeInTheDocument();
    expect(screen.getByTestId('jobs-mail-note')).toHaveTextContent(/one-shot/);
    expect(await screen.findByTestId('jobs-push')).toBeInTheDocument();
    expect(screen.getByTestId('jobs-prov-webpush')).toHaveTextContent('Not set yet');
    expect(screen.getByTestId('jobs-prov-firebase')).toHaveTextContent('Not set yet');
    expect(screen.getByTestId('jobs-prov-supabase')).toHaveTextContent('Not set yet');
  });

  it('shows a registered Firebase and Supabase plainly', async () => {
    pushMocks({ webpush: { enabled: true }, firebase: { registered: true, project_id: 'sham-pmis' }, supabase: { registered: true, url: 'https://abc.supabase.co' } });
    await signIn('pm');
    open();
    expect(await screen.findByTestId('jobs-prov-firebase')).toHaveTextContent('Registered');
    expect(screen.getByTestId('jobs-prov-supabase')).toHaveTextContent('Registered');
  });

  it('runs a job now with a reason', async () => {
    pushMocks();
    await signIn('pm');
    const u = userEvent.setup();
    open();
    await u.click(await screen.findByTestId('jobs-run-daily'));
    await u.type(await screen.findByTestId('jobs-run-dialog-reason'), 'Catch up after the outage');
    await u.click(screen.getByTestId('jobs-run-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('jobs-run-dialog-submit')).not.toBeInTheDocument());
  });

  it('renders in Arabic', async () => {
    pushMocks();
    await signIn('pm');
    open('ar');
    expect(await screen.findByTestId('page-jobs')).toBeInTheDocument();
    expect(screen.getByTestId('jobs-mail')).toBeInTheDocument();
  });
});
