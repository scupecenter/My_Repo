import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MethodologyLinkagePanel } from './MethodologyLinkagePanel';

const PID = '22222222-2222-4222-8222-222222222222';
const linkage = {
  project_id: PID, delivery_methodology: 'hybrid', config: {},
  governance: { ccb_mode: 'project_board', project_board_id: 'b1',
    effective_ccb_board_id: 'b1', fallback_authority: 'steering_committee',
    programme_id: null, portfolio_id: 'pf1' },
  ai: { provider: 'local', can_execute: false, human_in_the_loop: true, air_gapped_safe: true },
  ceremonies: [{ id: 'c1', project_id: PID, meeting_id: 'm1', ceremony_kind: 'ccb',
    methodology: 'hybrid', sprint_id: null, release_id: null, gate_code: 'G6',
    status: 'held', version: 1, meeting_title: 'CCB weekly',
    starts_at: '2026-12-30T10:00:00Z', ends_at: '2026-12-30T11:00:00Z',
    meeting_status: 'scheduled' }],
  outputs: [{ id: 'o1', ceremony_link_id: 'c1', project_id: PID,
    output_kind: 'change_request', title: 'Add carrier scope', body: '',
    owner_id: 'u1', due_at: '2027-01-05T00:00:00Z', status: 'proposed',
    confirmed_by: null, converted_kind: null, converted_id: null,
    converted_ref: null, owner_absent: false, delegate_user_id: null, version: 1 }],
  handover_batches: [{ id: 'h1', project_id: PID, release_id: 'r1', site_id: null,
    batch_code: 'PAC-1', acceptance_stage: 'pac', status: 'ready', owner_id: 'u1',
    due_at: '2027-01-10T00:00:00Z', om_workflow_ref: 'OM-1',
    governance_decision_ref: null, handed_over_at: null,
    custody_total: 1, custody_accepted: 0, version: 1 }],
  custody_transfers: [{ id: 'ct1', handover_batch_id: 'h1', from_user_id: 'u1',
    to_user_id: 'u2', asset_ref: 'ASSET-1', status: 'pending',
    accepted_by: null, version: 1 }],
  decisions_unified: [],
};
const report = {
  generated_at: '2026-12-30T00:00:00Z', total_projects: 4, counted_projects: 4,
  double_counted: 0, unassigned_projects: 1,
  ai: { provider: 'local', can_execute: false, human_in_the_loop: true, air_gapped_safe: true },
  by_methodology: ['waterfall', 'scrum', 'kanban', 'hybrid'].map((m) => ({
    delivery_methodology: m, projects: 1, open_items: 2, done_items: 1,
    blocked_items: 0, active_sprints: 1, handed_over_releases: 0, ceremonies: 1,
    outputs_proposed: 1, outputs_converted: 1, handover_open: 1, handover_done: 0 })),
};

describe('Methodology linkage panel', () => {
  it('shows ceremonies, outputs, handover and the four-methodology report; confirm posts human_confirmed', async () => {
    await signIn('pm');
    const calls: unknown[] = [];
    server.use(
      http.get(`${API_BASE}/projects/${PID}/methodology/linkage`, () => HttpResponse.json(linkage)),
      http.get(`${API_BASE}/methodology/linkage-report?project_id=${PID}`, () => HttpResponse.json(report)),
      http.post(`${API_BASE}/projects/${PID}/methodology/outputs/o1/confirm`,
        async ({ request }) => {
          calls.push(await request.json());
          return HttpResponse.json({ ...linkage.outputs[0], status: 'confirmed', version: 2 });
        }),
    );
    renderApp(<MethodologyLinkagePanel projectId={PID} />, { locale: 'en' });
    expect(await screen.findByTestId('linkage-ceremony-c1')).toBeTruthy();
    expect(screen.getByTestId('linkage-governance').textContent).toContain('can_execute=false');
    expect(screen.getByTestId('linkage-batch-h1').textContent).toContain('PAC');
    // the report is its own query: wait for it instead of assuming it
    // landed together with the linkage payload
    for (const m of ['waterfall', 'scrum', 'kanban', 'hybrid']) {
      expect(await screen.findByTestId(`linkage-report-${m}`)).toBeTruthy();
    }
    expect((await screen.findByTestId('linkage-export-csv')).getAttribute('href'))
      .toContain('format=csv');
    const u = userEvent.setup();
    await u.click(screen.getByTestId('linkage-confirm-o1'));
    expect(calls).toHaveLength(1);
    expect((calls[0] as { human_confirmed: boolean }).human_confirmed).toBe(true);
  });
});
