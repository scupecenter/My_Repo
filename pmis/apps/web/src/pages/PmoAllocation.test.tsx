import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { CapacityPlanSettings, PmoAllocation as PmoAllocationRow } from '@/api/types';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { PmoAllocation } from './PmoAllocation';

/** PMO-04 (migration 9669, contract 0.15.9669): dated allocation, request-and-commit, conflicts, simulation and settings. */

const page = () => renderApp(<Routes><Route path="/pmo/allocation" element={<PmoAllocation />} /></Routes>, { route: '/pmo/allocation' });

const ensureCivil = async () => {
  const cur = await api.get<CapacityPlanSettings>('/settings/capacity-plan');
  if (!cur.skills.some((s) => s.code === 'civil')) {
    await api.put('/settings/capacity-plan', { version: cur.version, body: { skills: [{ code: 'civil', name_en: 'Civil', name_ar: '' }], crews: [], efforts: [], days_per_week: 5, utilization_pct: 80, horizon_weeks: 8, reason: 'PMO-04 test' } });
  }
};

beforeEach(() => localStorage.clear());

describe('PMO allocation', () => {
  it('shows the seeded conflict and commits the seeded request', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    await ensureCivil();
    const u = userEvent.setup();
    page();
    await screen.findByTestId('pmoalloc-conflicts');
    expect(await screen.findByTestId('pmoalloc-qualification-gaps')).toBeInTheDocument();
    expect(screen.getByTestId('pmoalloc-conflict-00000000-0000-4000-8000-000000001004-2026-12-14')).toHaveTextContent('250%');
    const list = await api.get<{ items: PmoAllocationRow[] }>('/pmo/allocations');
    const req = list.items.find((a) => a.status === 'requested')!;
    expect(screen.getByTestId(`pmoalloc-row-${req.id}`)).toBeInTheDocument();
    await u.type(screen.getByTestId('pmoalloc-reason'), 'Approved for December');
    await u.click(screen.getByTestId(`pmoalloc-commit-${req.id}`));
    await waitFor(async () => expect((await api.get<{ items: PmoAllocationRow[] }>('/pmo/allocations')).items.find((a) => a.id === req.id)?.status).toBe('committed'));
  });

  it('requests capacity for a new person and simulates the overload', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    await ensureCivil();
    const u = userEvent.setup();
    page();
    await screen.findByTestId('pmoalloc-request');
    const list = await api.get<{ items: PmoAllocationRow[] }>('/pmo/allocations');
    const siteId = list.items[0]!.site_id;
    await u.type(screen.getByTestId('pmoalloc-req-site'), siteId);
    await u.type(screen.getByTestId('pmoalloc-req-person'), 'New Engineer');
    await pickSelect(u, screen.getByTestId('pmoalloc-req-skill'), 'civil');
    await u.type(screen.getByTestId('pmoalloc-req-start'), '2026-12-14');
    await u.type(screen.getByTestId('pmoalloc-req-end'), '2026-12-18');
    await u.clear(screen.getByTestId('pmoalloc-req-hours'));
    await u.type(screen.getByTestId('pmoalloc-req-hours'), '100');
    await u.click(screen.getByTestId('pmoalloc-req-submit'));
    await waitFor(async () => expect((await api.get<{ items: PmoAllocationRow[] }>('/pmo/allocations')).items.some((a) => a.person_name === 'New Engineer')).toBe(true));
    await u.click(screen.getByTestId('pmoalloc-sim-run'));
    expect(await screen.findByTestId('pmoalloc-sim-result')).toHaveTextContent('2 over');
  });

  it('enables dynamic reprioritization, previews a signal move and records the human decision', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('pmorp-panel');
    await u.click(screen.getByTestId('pmorp-enabled'));
    await u.type(screen.getByTestId('pmorp-reason'), 'Reprioritization on for the portfolio review');
    await u.click(screen.getByTestId('pmorp-save-settings'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/pmo/allocations/reprioritization')).enabled).toBe(true));
    await u.type(screen.getByTestId('pmorp-item-id-0'), 'top');
    await u.clear(screen.getByTestId('pmorp-item-score-0'));
    await u.type(screen.getByTestId('pmorp-item-score-0'), '80');
    await u.type(screen.getByTestId('pmorp-item-id-1'), 'riser');
    await u.clear(screen.getByTestId('pmorp-item-score-1'));
    await u.type(screen.getByTestId('pmorp-item-score-1'), '60');
    await u.clear(screen.getByTestId('pmorp-item-funding-1'));
    await u.type(screen.getByTestId('pmorp-item-funding-1'), '100');
    await u.clear(screen.getByTestId('pmorp-item-risk-1'));
    await u.type(screen.getByTestId('pmorp-item-risk-1'), '-100');
    await u.clear(screen.getByTestId('pmorp-item-strategy-1'));
    await u.type(screen.getByTestId('pmorp-item-strategy-1'), '100');
    await u.click(screen.getByTestId('pmorp-preview'));
    expect(await screen.findByTestId('pmorp-proposal-riser')).toBeInTheDocument();
    await u.type(screen.getByTestId('pmorp-proposer'), 'planner-1');
    await u.click(screen.getByTestId('pmorp-decide'));
    await waitFor(async () => {
      const state = await api.get<{ decisions: { approved_ids: string[]; status: string }[] }>('/pmo/allocations/reprioritization');
      expect(state.decisions[0]).toMatchObject({ status: 'approved_pending_apply', approved_ids: ['riser'] });
    });
  });

  it('saves allocation defaults (PMO type owned by #3865, not edited here)', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    page();
    await screen.findByTestId('pmoalloc-settings');
    expect(screen.queryByTestId('pmoalloc-set-type')).toBeNull();
    await u.clear(screen.getByTestId('pmoalloc-set-hours'));
    await u.type(screen.getByTestId('pmoalloc-set-hours'), '35');
    await u.click(screen.getByTestId('pmoalloc-set-save'));
    await u.type(await screen.findByTestId('pmoalloc-set-dialog-reason'), 'Allocation defaults updated');
    await u.click(screen.getByTestId('pmoalloc-set-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ default_weekly_hours: number }>('/settings/pmo-allocation')).default_weekly_hours).toBe(35));
  });
  it('shows qualification eligibility, alternatives, gaps and approves a waiver before assignment (PMI-07)', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    await ensureCivil();
    const u = userEvent.setup();
    page();
    await screen.findByTestId('pmoalloc-request');
    const list = await api.get<{ items: PmoAllocationRow[] }>('/pmo/allocations');
    const omar = list.items.find((a) => a.person_name === 'Omar Khalid')!;
    const layla = list.items.find((a) => a.person_name === 'Layla Mansour')!;
    await u.type(screen.getByTestId('pmoalloc-req-person-id'), omar.person_id!);
    await pickSelect(u, screen.getByTestId('pmoalloc-req-skill'), 'civil');
    await u.type(screen.getByTestId('pmoalloc-req-start'), '2027-02-01');
    await u.type(screen.getByTestId('pmoalloc-req-end'), '2027-02-05');
    await u.click(screen.getByTestId('pmoalloc-qual-check'));
    expect(await screen.findByTestId('pmoalloc-qual-status')).toHaveTextContent('Expired');
    expect(screen.getByTestId(`pmoalloc-qual-alt-${layla.person_id}`)).toHaveTextContent('Layla Mansour');
    await u.click(screen.getByTestId('pmoalloc-qual-gaps'));
    expect(await screen.findByTestId('pmoalloc-qual-gaps-result')).toHaveTextContent('2 holders, 1 gaps, 1 expiring soon, 0 waived');
    await u.type(screen.getByTestId('pmoalloc-waiver-from'), '2027-01-01');
    await u.type(screen.getByTestId('pmoalloc-waiver-until'), '2027-03-31');
    await u.type(screen.getByTestId('pmoalloc-waiver-reason'), 'Renewal booked, sponsor approved');
    await u.click(screen.getByTestId('pmoalloc-waiver-approve'));
    await waitFor(async () => expect(screen.getByTestId('pmoalloc-qual-status')).toHaveTextContent('Exempt'));
    expect(screen.getByTestId('pmoalloc-qual-waived')).toHaveTextContent('2027-03-31');
  });

});
