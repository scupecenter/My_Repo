import { fireEvent, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { PmoCommandCenter } from './PmoCommandCenter';

describe('PMO Command Center', () => {
  it('composes the four live read models and runs a proposal-only Assistant template', async () => {
    await signIn('pm');
    let posted: Record<string, unknown> | null = null;
    server.use(
      http.get(`${API_BASE}/settings/dashboard/portfolio`, () => HttpResponse.json({ enabled: true })),
      http.get(`${API_BASE}/settings/dashboard/portfolio-insight`, () => HttpResponse.json({
        settings: { enabled: true, benchmark_min_sample: 3, capability_target_maturity: 3, coverage_default_radius_km: 5, engagement_overdue_days: 7, contractor360_min_sample: 3, notify_admins: false },
        version: 1, updated_at: null,
      })),
      http.get(`${API_BASE}/portfolio/insight`, () => HttpResponse.json({
        settings: {}, stakeholder_engagements: [{ code: 'S1', title_en: 'S', title_ar: null }],
        benchmark_metrics: [], telecom_capabilities: [], site_coverage_profiles: [], lesson_project_links: [],
      })),
      http.get(`${API_BASE}/portfolio/insight/stakeholder-engagement`, () => HttpResponse.json({ overdue_actions: 2, by_sentiment: {}, quadrants: {} })),
      http.get(`${API_BASE}/portfolio/insight/capability-map`, () => HttpResponse.json({ target_maturity: 3, domains: [] })),
      http.get(`${API_BASE}/portfolio/insight/contractor-360`, () => HttpResponse.json({ contractors: [] })),
      http.get(`${API_BASE}/portfolio/insight/coverage-layer`, () => HttpResponse.json({ layer: [] })),
      http.get(`${API_BASE}/settings/pmo-predictive`, () => HttpResponse.json({
        settings: { enabled: true, forecast_weeks: 4, warn_slope_pct: 1, critical_slope_pct: 2 }, version: 1,
      })),
      http.get(`${API_BASE}/pmo/risks/predictive`, () => HttpResponse.json({
        forecast: { warning: 'watch' }, health: { index: 82, band: 'green', components: [] },
      })),
      http.get(`${API_BASE}/pmo/control-tower`, () => HttpResponse.json({ sla_breaches: 1, items: [] })),
      http.get(`${API_BASE}/steering-committee`, () => HttpResponse.json({
        generated_at: '2026-12-24T00:00:00Z', settings: {}, committees: [], submissions: [],
        report: { submissions_total: 5, by_stage: {}, by_kind: {}, decisions_total: 3, by_outcome: {}, actions_open: 2, actions_overdue: 1, actions_escalated: 0, actions_closed: 4, ack_overdue: 0, risk_escalations: [], decision_follow_up: [] },
      })),
      http.get(`${API_BASE}/settings/automation-tower`, () => HttpResponse.json({
        settings: { enabled: true, silent_enabled: true, notify_admins: true, heartbeat_stale_minutes: 15, success_stale_hours: 24, connector_stale_hours: 24, alert_repeat_hours: 4, scan_interval_minutes: 15, engines: {} },
        can_edit: false, health: 'green', engines: [], jobs: [], connectors: [], escalation: {},
        silent_alerts: { open: 0, items: [] }, summary: { jobs_active: 4, jobs_total: 5, rules_effective: 8, rules_total: 9 },
      })),
      http.post(`${API_BASE}/ask`, async ({ request }) => {
        posted = await request.json() as Record<string, unknown>;
        return HttpResponse.json({
          engine: 'ai', text: 'Prepared brief', resolved: {}, confirm_query: false,
          sources: [{ entity: 'steering_submission', id: 'sub-1', display: 'Submission 1', href: '/steering-committee?submission=sub-1' }],
        });
      }),
    );
    renderApp(<Routes><Route path="/pmo/command-center" element={<PmoCommandCenter />} /></Routes>, { route: '/pmo/command-center' });
    expect(await screen.findByTestId('pmo-command-stakeholders')).toHaveTextContent('1');
    expect(await screen.findByTestId('pmo-command-overdue-engagement')).toHaveTextContent('2');
    expect(screen.getByTestId('pmo-command-overdue-engagement').querySelectorAll('a')).toHaveLength(2);
    expect(await screen.findByTestId('pmo-command-health')).toHaveTextContent('82');
    expect(await screen.findByTestId('pmo-command-submissions')).toHaveTextContent('5');
    expect(await screen.findByTestId('pmo-command-jobs')).toHaveTextContent('4/5');
    fireEvent.click(screen.getByTestId('pmo-assistant-run-steering_meeting'));
    expect(await screen.findByTestId('pmo-assistant-answer')).toHaveTextContent('Prepared brief');
    expect(posted).toMatchObject({ context: { filters: { pmo_assistant_template: 'steering_meeting', pmo_assistant_mode: 'prepare', proposal_only: true } } });
    expect(String((posted as Record<string, unknown> | null)?.question)).toContain('Writing, approving, executing and sending are forbidden');
  });
});
