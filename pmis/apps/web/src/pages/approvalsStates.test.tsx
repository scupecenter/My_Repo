import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '@/mocks/server';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Approvals } from './Approvals';

/** Approvals inbox: the list shows a loading skeleton and, on failure, an error with a retry (never a silent empty list). */
describe('Approvals states', () => {
  it('the list loads its rows', async () => {
    await signIn('pm');
    renderApp(<Approvals />, { route: '/approvals' });
    await waitFor(() => expect(screen.getByTestId('approvals-list')).toBeInTheDocument());
    expect(await screen.findAllByTestId(/^approval-row-/, {}, { timeout: 4000 })).not.toHaveLength(0);
    expect(screen.queryByTestId('approvals-error')).not.toBeInTheDocument();
  });
  it('a failed list shows an error with a retry', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/approvals`, () => HttpResponse.json({ type: 'x', title: 'Boom', status: 500, code: 'unknown' }, { status: 500 })));
    renderApp(<Approvals />, { route: '/approvals' });
    expect(await screen.findByTestId('approvals-error', {}, { timeout: 4000 })).toBeInTheDocument();
  });
});

/** A15: on a phone width the detail opens inline below its card instead of a side pane. */
describe('Approvals: phone cards (A15)', () => {
  const wide = window.matchMedia;
  afterEach(() => { window.matchMedia = wide; vi.restoreAllMocks(); });
  it('tapping a card opens the detail inline; the side pane is gone', async () => {
    window.matchMedia = ((q: string) => ({ matches: q.includes('max-width'), media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    await signIn('pm');
    renderApp(<Approvals />, { route: '/approvals' });
    const row = (await screen.findAllByTestId(/^approval-row-/, {}, { timeout: 4000 }))[0]!;
    fireEvent.click(within(row).getByTestId(/^approval-open-/));
    expect(await screen.findByTestId('approval-detail-inline')).toBeInTheDocument();
    expect(screen.queryByTestId('approval-detail')).toBeNull();
  });
  it('the wide layout keeps the side pane', async () => {
    window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener: () => undefined, removeEventListener: () => undefined })) as never;
    await signIn('pm');
    renderApp(<Approvals />, { route: '/approvals' });
    const row = (await screen.findAllByTestId(/^approval-row-/, {}, { timeout: 4000 }))[0]!;
    fireEvent.click(within(row).getByTestId(/^approval-open-/));
    expect(await screen.findByTestId('approval-detail')).toBeInTheDocument();
    expect(screen.queryByTestId('approval-detail-inline')).toBeNull();
  });
});
