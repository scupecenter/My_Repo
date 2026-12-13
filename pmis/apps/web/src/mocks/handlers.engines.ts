import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';
import { viewer } from './db';
import { guard } from './handlers';

/**
 * Engine package I mock: GET /engines/catalogue. The orchestration registry section is present only for a
 * caller with `view` on admin.settings (the demo pm); everyone else gets the catalogue without it, exactly
 * as the server answers. Synthetic rows; counts reconcile (3 engines: 2 both-layer, 1 PMO).
 */
const ORCHESTRATION = {
  registry: 'engines/orchestration.ts',
  engine_count: 3,
  layers: { pmis: 0, pmo: 1, both: 2 },
  health_counts: { ok: 1, off: 0, partial: 0, error: 0, event_driven: 1, not_registered: 1 },
  registry_errors: [],
  driving: {
    event_intake: 'automation_emit_event(source, event, subject, dedupe), OFF until event_intake is on',
    flows: 'Settings > Alerts > Automations: rules OFF, preview/dry-run, fire log',
    scheduler: 'job_registry + jobEnabled: admin switch per loop; run history in job_runs',
    pmo_ticks: 'pmo_ticks: six ticks OFF, journalled, gated by job code pmo_ticks',
    state_time_ticks: 'state/approval + time/scheduler/calendar/locks ticks',
    activation: 'System Admin only, in each engine settings door and job_registry; nothing here activates anything',
  },
  automation_settings: { master: false, event_intake: false },
  automation_flows_present: false,
  pmo_ticks_present: false,
  job_runs_available: true,
  engines: [
    {
      key: 'automation', layer: 'both', triggers: ['event:engine_event', 'schedule:daily_scan'], links: ['notifications'],
      settings_door: 'Settings > Alerts > Automations (ALL OFF; rules OFF; preview + fire log)', job_codes: ['automation_flows'],
      carrier: '#3471', health: 'not_registered',
      jobs: [{ code: 'automation_flows', is_active: false, cadence: null, last_run_at: null, last_error: false, registered: false }],
    },
    {
      key: 'notifications', layer: 'both', triggers: ['event:notify_emit', 'schedule:policy_tick'], links: ['automation'],
      settings_door: 'Settings > Alerts > Notifications (type x channel, OFF default)', job_codes: ['notification_policy'],
      carrier: '#3881/#3889', health: 'ok',
      jobs: [{ code: 'notification_policy', is_active: true, cadence: 'hourly', last_run_at: '2026-12-12T08:00:00.000Z', last_error: false }],
    },
    {
      key: 'allocation_capacity', layer: 'pmo', triggers: ['schedule:pmo_ticks', 'event:demand_accepted'], links: ['automation'],
      settings_door: 'PMO settings > Allocation', job_codes: [], carrier: '#3916', health: 'event_driven', jobs: [],
    },
  ],
};

export const enginesHandlers = [
  http.get(`${B}/engines/catalogue`, () => {
    const g = guard();
    if (g) return g;
    const admin = viewer()?.nav.includes('admin.settings');
    return HttpResponse.json({
      ...(admin ? { orchestration: ORCHESTRATION } : {}),
      relations: { catalogue: 'register_links', links: [], link_count: 0 },
      graph: { dependency_types: ['FS', 'SS', 'FF', 'SF'], limits: { maxNodes: 500, maxEdges: 2000 } },
      documents: { slot_owner_kinds: ['task', 'party'], global_owner_kinds: ['party'] },
      esign: { states: ['draft', 'sent', 'signed'], transitions: { draft: ['sent'] }, document_ref_kinds: ['slot', 'record', 'legacy'] },
    });
  }),
];
