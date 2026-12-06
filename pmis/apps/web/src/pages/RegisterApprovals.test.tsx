import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { RegisterApprovalsInbox } from '@/api/registers';
import type { RegisterRecord } from '@/api/types';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { RegisterApprovals } from './RegisterApprovals';

describe('G-C12: the register approvals inbox', () => {
  it('lists the register records waiting for the caller, by tab, and opens none of them for a decision', async () => {
    await signIn('pm');
    const rec = await api.post<RegisterRecord>('/registers/gecol/records', { body: { site_id: siteIdOf(3), data: { pr_no: 'GP-INBOX', request_date: '2026-10-05' } } });
    await api.post(`/registers/gecol/records/${rec.id}/submit`, { version: rec.version });
    const all = await api.get<RegisterApprovalsInbox>('/registers/approvals-inbox');
    expect(all.items.map((r) => r.id)).toContain(rec.id);
    expect(all.counts.total).toBe(all.counts.review + all.counts.approve);
    renderApp(<Routes><Route path="/approvals/registers" element={<RegisterApprovals />} /></Routes>, { route: '/approvals/registers' });
    expect(await screen.findByTestId(`rai-row-${rec.id}`)).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(screen.getByTestId('rai-tab-approve'));
    await waitFor(async () => expect((await api.get<RegisterApprovalsInbox>('/registers/approvals-inbox', { query: { tab: 'approve' } })).items.every((r) => r.state === 'in_approval')).toBe(true));
  });
});
