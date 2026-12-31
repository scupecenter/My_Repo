import { screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { MyWork } from './MyWork';
import { Portfolio } from './Portfolio';

/** DOM-35: methodology badge in project lists, the methodology roll-up
 * card on Portfolio, and the caller's agile items in My Work. */
const PID = '22222222-2222-4222-8222-222222222222';

function mockMethodology() {
  server.use(
    http.get(`${API_BASE}/methodology/portfolio-rollup`, () => HttpResponse.json({
      by_methodology: [
        { delivery_methodology: 'scrum', projects: 2, open_items: 5, done_items: 3, remaining_points: 13, handed_over_releases: 1 },
        { delivery_methodology: 'waterfall', projects: 1, open_items: 0, done_items: 0, remaining_points: 0, handed_over_releases: 0 },
      ],
      generated_at: '2026-12-31T00:00:00Z',
    })),
    http.get(`${API_BASE}/projects/:id/methodology/effective`, ({ params }) => HttpResponse.json({
      project_id: params.id, code: 'PRJ-1', delivery_methodology: 'scrum',
      inherited_default_methodology: 'waterfall', methodology_source: 'project',
      handover_mode: 'standard', version: 1, config: {}, roles: [],
      missing_required_roles: [], visible_tabs: [],
      handover: { mode: 'standard', open_releases: 0, handed_over_releases: 0, latest_status: null },
    })),
  );
}

describe('DOM-35 delivery reachability', () => {
  it('Portfolio shows the methodology roll-up card and a methodology badge per project', async () => {
    await signIn('pm');
    const s = await api.get<{ version: number }>('/settings/dashboard/portfolio');
    await api.put('/settings/dashboard/portfolio', { version: s.version, body: { enabled: true, reason: 'DOM-35 test' } });
    mockMethodology();
    renderApp(<Routes><Route path="/portfolio" element={<Portfolio />} /></Routes>, { route: '/portfolio' });
    const card = await screen.findByTestId('portfolio-methodology-rollup');
    expect(card).toHaveTextContent('Delivery methodology roll-up');
    expect(await screen.findByTestId('portfolio-methodology-scrum')).toHaveTextContent('Scrum');
    expect(screen.getByTestId('portfolio-methodology-scrum')).toHaveTextContent('13');
    const badge = await screen.findByTestId('portfolio-project-program-0-methodology');
    expect(badge).toHaveTextContent('Scrum');
    expect(badge.getAttribute('href')).toContain('/agile');
  });

  it('My Work lists the caller open agile items linked to the delivery page', async () => {
    await signIn('pm');
    const me = await api.get<{ user: { id: string } }>('/me');
    server.use(
      http.get(`${API_BASE}/portfolio/rollup`, () => HttpResponse.json({
        ref_date: '2026-12-31',
        projects: [{
          project: { id: PID, code: 'PRJ-1', name_en: 'Project One', name_ar: null },
          sites: 1, progress_pct: 10, planned_pct: 20, spi: 0.5, rag: 'amber',
          regions: [], best_site: null, worst_site: null,
        }],
      })),
      http.get(`${API_BASE}/projects/${PID}/agile/board`, () => HttpResponse.json({
        effective: { project_id: PID, code: 'PRJ-1', delivery_methodology: 'scrum' },
        items: [
          { id: 'item-1', project_id: PID, sprint_id: null, release_id: null, kind: 'story',
            title: 'Build the feeder', status: 'in_progress', priority: 'high', story_points: 5,
            assignee_id: me.user.id, board_column: 'in_progress', swimlane: null,
            service_class: 'standard', rank: 1, due_at: '2027-01-15T00:00:00Z',
            description: null, estimate_hours: null, acceptance_criteria: null,
            dor_checked: [], dod_checked: [], delivery_track: 'flex', rollup_weight: 1,
            created_at: '2026-12-31T00:00:00Z', started_at: null, completed_at: null, version: 1 },
          { id: 'item-2', project_id: PID, sprint_id: null, release_id: null, kind: 'story',
            title: 'Someone else item', status: 'ready', priority: 'low', story_points: 1,
            assignee_id: '33333333-3333-4333-8333-333333333333', board_column: 'ready', swimlane: null,
            service_class: 'standard', rank: 2, due_at: null,
            description: null, estimate_hours: null, acceptance_criteria: null,
            dor_checked: [], dod_checked: [], delivery_track: 'flex', rollup_weight: 1,
            created_at: '2026-12-31T00:00:00Z', started_at: null, completed_at: null, version: 1 },
        ],
        sprints: [], releases: [], sites: [], wip_violations: [], burndown: [], cfd: [],
        active_sprint_id: null,
        metrics: { total_items: 2, done_items: 0, blocked_items: 0, total_points: 6,
          done_points: 0, remaining_points: 6, avg_cycle_hours: null,
          avg_lead_hours: null, velocity_history: [] },
      })),
    );
    renderApp(<MyWork />, { route: '/my-work' });
    const item = await screen.findByTestId('my-work-agile-item-item-1');
    expect(item).toHaveTextContent('Build the feeder');
    expect(item).toHaveTextContent('PRJ-1');
    expect(screen.queryByTestId('my-work-agile-item-item-2')).toBeNull();
  });
});
