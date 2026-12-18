import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage, RegisterRecordPage } from './Register';

/** Error states of the register screens (backfill): list load failure with retry, definitions failure, record-page miss, save failure keeps the data. */
const Routed = () => (
  <Routes>
    <Route path="/registers/:key" element={<RegisterPage />} />
    <Route path="/registers/:key/records/:id" element={<RegisterRecordPage />} />
  </Routes>
);
const at = (key: string, q = '') => ({ route: `/registers/${key}${q}` });
const problem = (status: number, code: string, title: string) =>
  HttpResponse.json({ type: 'about:blank', title, status, code }, { status, headers: { 'Content-Type': 'application/problem+json' } });

describe('register screens: error states', () => {
  it('a failed list load shows the error state and the retry loads the rows', async () => {
    await signIn('pm');
    let fail = true;
    server.use(http.get(`${API_BASE}/registers/:key/records`, () => (fail ? problem(500, 'internal', 'Down') : undefined)));
    renderApp(<Routed />, at('dismantle'));
    const u = userEvent.setup();
    expect(await screen.findByTestId('state-error')).toBeInTheDocument();
    fail = false;
    await u.click(screen.getByTestId('state-error-retry'));
    await waitFor(() => expect(screen.queryByTestId('state-error')).not.toBeInTheDocument());
    expect(await screen.findByTestId('register-new')).toBeInTheDocument();
  });

  it('a failed definitions load says something went wrong instead of redirecting', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers`, () => problem(500, 'internal', 'Down')));
    renderApp(<Routed />, at('dismantle'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong.');
  });

  it('a record page for a record that cannot be read says so instead of hanging', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/registers/:key/records/:id`, () => problem(404, 'not_found', 'none')));
    renderApp(<Routed />, at('dismantle', '/records/00000000-0000-0000-0000-000000000000'));
    await waitFor(() => expect(screen.getByTestId('register-record-missing')).toHaveTextContent('This record or register was not found.'), { timeout: 10000 });
  });

  it('a failed save toasts the error and keeps the typed data', async () => {
    await signIn('pm');
    server.use(http.post(`${API_BASE}/registers/:key/records`, () => problem(500, 'internal', 'Save is down')));
    renderApp(<Routed />, at('dismantle'));
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'WM103');
    await u.click(await screen.findByTestId('reg-site-opt-WM103'));
    await u.selectOptions(screen.getByTestId('reg-record-type'), 'cw');
    await u.type(screen.getByTestId('reg-field-rfd_date'), '2026-09-01');
    await u.click(screen.getByTestId('reg-save'));
    const toast = (await screen.findAllByTestId('toast')).find((x) => x.getAttribute('data-kind') === 'err');
    expect(toast, 'an error toast').toBeTruthy();
    expect(screen.getByTestId('reg-field-rfd_date')).toHaveValue('2026-09-01');   // nothing typed is lost
  });

  it('a failed edit of a stale version toasts the conflict and keeps the form', async () => {
    await signIn('pm');
    server.use(http.patch(`${API_BASE}/registers/:key/records/:id`, () => problem(412, 'version_conflict', 'Stale')));
    renderApp(<Routed />, at('dismantle'));
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    await u.type(await screen.findByTestId('reg-site-search'), 'WM103');
    await u.click(await screen.findByTestId('reg-site-opt-WM103'));
    await u.selectOptions(screen.getByTestId('reg-record-type'), 'cw');
    await u.type(screen.getByTestId('reg-field-rfd_date'), '2026-09-01');
    await u.click(screen.getByTestId('reg-save'));
    // the create succeeded; now edit against the stale-version mock
    // the form re-renders after the create: look the field up again on every try instead of holding a stale element
    await waitFor(async () => { await u.clear(await screen.findByTestId('reg-field-rfd_date')); }, { timeout: 10000 });
    await u.type(screen.getByTestId('reg-field-rfd_date'), '2026-09-02');
    await u.click(screen.getByTestId('reg-save'));
    const toast = (await screen.findAllByTestId('toast')).find((x) => x.getAttribute('data-kind') === 'err');
    expect(toast, 'an error toast').toBeTruthy();
    expect(screen.getByTestId('reg-field-rfd_date')).toHaveValue('2026-09-02');
  });
});
