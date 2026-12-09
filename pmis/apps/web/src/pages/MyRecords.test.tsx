import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MyRecords } from './MyRecords';

const Routed = () => (
  <Routes>
    <Route path="/my-records" element={<MyRecords />} />
  </Routes>
);

describe('My records (FT-26)', () => {
  it('shows one record per bucket: created, assigned (claim), awaiting (submit)', async () => {
    await signIn('pm');
    const sites = await api.get<{ items: { id: string }[] }>('/sites', { query: { limit: 3 } });
    const [s1, s2, s3] = sites.items;
    const base = (pr: string) => ({ scope: 'CW', delivery: 'Outsourced', pr_no: pr, pr_date: '2026-01-05', order_status: 'Open' });
    const a = await api.post<{ id: string }>('/registers/procurement/records', { body: { site_id: s1!.id, data: base('PR-Q1') } });
    const b = await api.post<{ id: string; version: number }>('/registers/procurement/records', { body: { site_id: s2!.id, data: base('PR-Q2') } });
    const c = await api.post<{ id: string; version: number }>('/registers/procurement/records', { body: { site_id: s3!.id, data: base('PR-Q3') } });
    await api.post(`/registers/procurement/records/${b.id}/claim`, { version: b.version });
    await api.post(`/registers/procurement/records/${c.id}/submit`, { version: c.version });
    renderApp(<Routed />, { route: '/my-records' });
    const created = await screen.findByTestId('my-records-bucket-created');
    expect(await within(created).findByTestId(`my-rec-row-${a.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('my-records-count-created')).toHaveTextContent('1');
    const assigned = await screen.findByTestId('my-records-bucket-assigned');
    expect(await within(assigned).findByTestId(`my-rec-row-${b.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('my-records-count-assigned')).toHaveTextContent('1');
    const awaiting = await screen.findByTestId('my-records-bucket-awaiting');
    expect(await within(awaiting).findByTestId(`my-rec-row-${c.id}`)).toBeInTheDocument();
    expect(screen.getByTestId('my-records-count-awaiting')).toHaveTextContent('1');
    expect(within(awaiting).getByTestId(`my-rec-state-${c.id}`)).toHaveTextContent('In approval');
  });

  it('shows the empty state when the queue is empty', async () => {
    await signIn('auditor');
    renderApp(<Routed />, { route: '/my-records' });
    expect(await screen.findByTestId('my-records-empty')).toBeInTheDocument();
    expect(screen.getByTestId('my-records-count-assigned')).toHaveTextContent('0');
  });
});
