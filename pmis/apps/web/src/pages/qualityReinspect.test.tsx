import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import type { RegisterRecord } from '@/api/types';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** B14 (F12, contract 0.15.9531): re-inspection of a failed Quality inspection, and bulk submit / approve / return in the register bar. */
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;
const create = (type: string, data: Record<string, unknown>) => api.post<RegisterRecord>('/registers/quality/records', { body: { site_id: siteIdOf(3), record_type: type, data: { title: 'Inspection', ...data } } });
/** Create, then take the record through its levels to approved (as the System Admin of the mock). */
async function make(type: string, data: Record<string, unknown>): Promise<RegisterRecord> {
  let r = await create(type, data);
  for (let i = 0; i < 4 && r.state !== 'approved'; i += 1) {
    const op = (['submit', 'review', 'approve'] as const).find((o) => r.allowed_actions?.includes(o));
    if (!op) break;
    await api.post(`/registers/quality/records/${r.id}/${op}`, { version: r.version }).catch((e: ApiError) => { throw new Error(op + ' ' + JSON.stringify(e.problem ?? e.message)); });
    r = await api.get<RegisterRecord>(`/registers/quality/records/${r.id}`);
  }
  return r;
}

beforeEach(() => resetQcMocks());

describe('re-inspection', () => {
  it('a failed QC record gets a linked Pending record, one open at a time; other records are refused', async () => {
    await signIn('pm');
    const failed = await make('qc', { record_code: 'QC-RI-1', description: 'Cable tray alignment', severity: 'Major', result: 'Fail' });
    expect(failed.allowed_actions).toContain('reinspect');
    const again = await api.post<RegisterRecord>(`/registers/quality/records/${failed.id}/reinspect`, { body: {} });
    expect(again.data).toMatchObject({ record_code: 'QC-RI-1-R1', linked_record: 'QC-RI-1', result: 'Pending', description: 'Cable tray alignment', severity: 'Major' });
    expect(again.state).toBe('entry');
    expect(await errCode(api.post(`/registers/quality/records/${failed.id}/reinspect`, { body: {} }))).toBe('409:conflict');
    const old = await api.get<RegisterRecord>(`/registers/quality/records/${failed.id}`);
    expect(old.state).toBe('approved');
    const draft = await create('qc', { record_code: 'QC-RI-5', result: 'Fail' });
    expect(draft.allowed_actions).not.toContain('reinspect'); // not approved yet
    expect(await errCode(api.post(`/registers/quality/records/${draft.id}/reinspect`, { body: {} }))).toBe('422:validation_failed');

    const passed = await make('qc', { record_code: 'QC-RI-2', result: 'Pass' });
    expect(passed.allowed_actions).not.toContain('reinspect');
    expect(await errCode(api.post(`/registers/quality/records/${passed.id}/reinspect`, { body: {} }))).toBe('422:validation_failed');
    const snag = await make('snag', { record_code: 'SN-RI-3', result: 'Fail' });
    expect(snag.allowed_actions).not.toContain('reinspect');
  });

  it('the drawer button creates the re-inspection and opens it', async () => {
    await signIn('pm');
    const failed = await make('itp', { record_code: 'ITP-RI-4', result: 'Rejected' });
    const u = userEvent.setup();
    renderApp(<Routed />, { route: `/registers/quality?record=${failed.id}` });
    await u.click(await screen.findByTestId('reg-reinspect'));
    await waitFor(async () => {
      const list = await api.get<{ items: RegisterRecord[] }>('/registers/quality/records', { query: { limit: '100' } });
      expect(list.items.some((r) => r.data.linked_record === 'ITP-RI-4')).toBe(true);
    });
  });
});

describe('bulk submit, approve and return', () => {
  it('each picked record goes through its own door; the ones that cannot move are named', async () => {
    await signIn('pm');
    const a = await create('qc', { record_code: 'QC-BK-1' });
    const b = await create('qc', { record_code: 'QC-BK-2' });
    const done = await make('qc', { record_code: 'QC-BK-3' }); // already approved: cannot be submitted again
    const u = userEvent.setup();
    renderApp(<Routed />, { route: '/registers/quality' });
    for (const r of [a, b, done]) await u.click(await screen.findByTestId(`reg-select-${r.id}`));
    await u.click(await screen.findByTestId('register-bulk-submit'));
    expect(await screen.findByText(/Done: 2\. Not done: 1\./)).toBeInTheDocument();
    await waitFor(async () => expect((await api.get<RegisterRecord>(`/registers/quality/records/${a.id}`)).state).not.toBe('entry'));
    expect((await api.get<RegisterRecord>(`/registers/quality/records/${b.id}`)).state).not.toBe('entry');

    // return needs a note and goes record by record
    await u.click(await screen.findByTestId('register-bulk-reject'));
    await u.type(await screen.findByTestId('reject-note'), 'Photos missing');
    await u.click(screen.getByTestId('reject-submit'));
    await waitFor(async () => expect((await api.get<RegisterRecord>(`/registers/quality/records/${a.id}`)).state).toBe('entry'));
  });
});

