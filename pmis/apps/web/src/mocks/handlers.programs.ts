import { http, HttpResponse } from 'msw';
import { API_BASE } from '@/api/client';
import { guard } from './handlers';

const B = API_BASE;

const rollup = {
  project_count: 1, sites: 10, progress_pct: 50, planned_pct: 60, spi: 0.9,
  budget: {
    capex_planned: 100, capex_actual: 80, opex_planned: 20, opex_actual: 25,
    unclassified_planned: 0, unclassified_actual: 0,
    planned: 120, actual: 105, variance: 15,
  },
  risks_open: 2, issues_open: 1,
  acceptance: { pac_done: 3, pac_total: 4, dlp_open: 1, fac_done: 1, fac_total: 4 },
  om_readiness: { sites_ready: 6, sites_total: 10, pct: 60 },
  benefits: { planned: 200, realized: 150, realization_pct: 75 },
};
const program = {
  id: '00000000-0000-4000-8000-0000000000p1'.replace('p', 'a'),
  code: 'PRG-1', name_en: 'Network Expansion', name_ar: 'توسعة الشبكة', status: 'active',
};
const project = {
  project_id: '00000000-0000-4000-8000-0000000000b1', program_id: program.id,
  code: 'PRJ-1', name_en: 'Tripoli Rollout', name_ar: 'نشر طرابلس',
  sites: 10, progress_pct: 50, planned_pct: 60, spi: 0.9, risks_open: 2, issues_open: 1,
};
const standalone = {
  ...project, project_id: '00000000-0000-4000-8000-0000000000b2',
  program_id: null, code: 'PRJ-2', name_en: 'Standalone Project', name_ar: 'مشروع مستقل',
};

/** Programs part 2 mocks: portfolio, program dashboard, platform scope. */
export const programsHandlers = [
  http.get(`${B}/programs/portfolio`, () => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      programs: [{ program, projects: [project], rollup }],
      standalone_projects: [standalone],
      standalone_rollup: rollup,
      totals: { ...rollup, project_count: 2 },
      counted_project_ids: [project.project_id, standalone.project_id],
    });
  }),
  http.get(`${B}/programs/:id/dashboard`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      program: { ...program, id: String(params.id) }, projects: [project], rollup,
    });
  }),
  http.get(`${B}/programs/:id/platform-scope`, ({ params }) => {
    const g = guard(); if (g) return g;
    return HttpResponse.json({
      scope_kind: 'programme', programme_id: String(params.id),
      project_ids: [project.project_id], project_count: 1,
      services: [{ service: 'notifications', engine: 'existing', scope_filter: 'project_ids' },
        { service: 'ai_ask', engine: 'existing', scope_filter: 'project_ids', can_execute: false, hitl_mandatory: true, external_blocked: true }],
      grants_no_bypass: ['rls', 'custody', 'fac_closure', 'contract_owner'],
    });
  }),
];
