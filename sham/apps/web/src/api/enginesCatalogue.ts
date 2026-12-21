import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/**
 * Engine package I: GET /engines/catalogue. The `orchestration` section (the ONE registry of every engine:
 * layer, triggers, links, complete-settings door, scheduler codes, live health) is present ONLY for a caller
 * holding `view` on `admin.settings`; the server omits it for everyone else. This screen is read-only:
 * activation stays in each engine's own settings door (full settings, OFF defaults) and in `job_registry`.
 */
interface EngineJobState {
  code: string;
  is_active: boolean;
  cadence: string | null;
  last_run_at: string | null;
  last_error: boolean;
  registered?: boolean;
}
interface EngineEntry {
  key: string;
  layer: 'pmis' | 'pmo' | 'both';
  triggers: string[];
  links: string[];
  settings_door: string;
  job_codes: string[];
  carrier: string;
  health: string;
  jobs: EngineJobState[];
}
export interface Orchestration {
  registry: string;
  engine_count: number;
  layers: { pmis: number; pmo: number; both: number };
  health_counts: Record<string, number>;
  registry_errors: string[];
  driving: Record<string, string>;
  automation_settings: unknown;
  automation_flows_present: boolean;
  pmo_ticks_present: boolean;
  job_runs_available?: boolean;
  engines: EngineEntry[];
}
interface EngineCatalogue {
  orchestration?: Orchestration;
  relations: { catalogue: string; links: { from_register: string; field: string; to_register: string }[]; link_count: number };
  graph: { dependency_types: string[]; limits: Record<string, number> };
  documents: { slot_owner_kinds: string[]; global_owner_kinds: string[] };
  esign: { states: string[]; transitions: Record<string, string[]>; document_ref_kinds: string[] };
}

export const useEngineCatalogue = (enabled: boolean) =>
  useQuery({ queryKey: ['engines-catalogue'], enabled, staleTime: 60_000, queryFn: () => api.get<EngineCatalogue>('/engines/catalogue') });

/** Counts reconcile: layer counts and health counts each sum to the engine count, and the rows match it. */
export function orchestrationCountsReconcile(o: Orchestration): boolean {
  const layers = o.layers.pmis + o.layers.pmo + o.layers.both;
  const health = Object.values(o.health_counts).reduce((a, b) => a + b, 0);
  return o.engine_count === o.engines.length && layers === o.engine_count && health === o.engine_count;
}

/**
 * Where each engine's complete settings already live in this client, so the admin screen links to the
 * existing door instead of activating anything itself. An engine whose door is not in this tree yet
 * (its carrier is still open) shows the door named by the registry, unlinked.
 */
export const ENGINE_DOOR_ROUTES: Record<string, string> = {
  settings: '/admin/settings/data/values',
  state_approval: '/admin/settings/workflow/levels',
  time: '/admin/settings/data/schedules',
  notifications: '/admin/settings/alerts/policy',
  metrics: '/admin/settings/screens/dashboard',
  import: '/admin/settings/data/imports',
  export_print: '/admin/settings/data/export',
  template_form: '/admin/settings/documents/forms',
  search: '/admin/settings/documents/search',
  scoring_health: '/admin/settings/data/values',
  validation_contract: '/admin/settings/data/values',
  labels_i18n: '/admin/settings/screens/interface',
  attachment: '/admin/settings/data/file-limits',
  permissions: '/admin/matrix',
  audit_logs: '/admin/settings/security/viewlog',
  registers: '/admin/settings/registers/columns',
  branding_client_setup: '/admin/settings/identity',
  relations_graph: '/admin/settings/alerts/triggers',
  locks: '/admin/settings/security/locks',
  automation: '/admin/settings/alerts/automation',
  integration: '/admin/settings/alerts/outbound',
  report_center: '/reports',
  connect_messaging: '/messages',
  comments: '/admin/settings/alerts/threads',
  data_quality: '/admin/settings/data/quality',
  allocation_capacity: '/admin/settings/screens/capacity',
  finance_evm: '/admin/settings/screens/finance-hub',
  project_portfolio: '/dashboard',
  widget_kpi: '/admin/settings/screens/dashboard',
  identity_auth: '/admin/settings/security/pages',
  numbering: '/admin/settings/documents/numbering',
  retention_archive: '/admin/settings/security/retention',
  backup_dr: '/admin/settings/data/health',
  offline_sync: '/admin/settings/screens/field-mode',
  presence_realtime: '/messages',
  saved_views: '/dashboard',
  entity_merge_dedupe: '/admin/settings/data/imports',
  documents_esign: '/admin/settings/documents/types',
};

/** The driving doors: event intake, flows, the scheduler gate and the PMO ticks, each in its own home. */
export const DRIVING_DOORS: readonly { key: string; to: string }[] = [
  { key: 'event_intake', to: '/admin/settings/alerts/automation' },
  { key: 'flows', to: '/admin/settings/alerts/automation' },
  { key: 'scheduler', to: '/admin/logs/job-runs' },
  { key: 'pmo_ticks', to: '/admin/settings/data/schedules' },
  { key: 'state_time_ticks', to: '/admin/settings/data/schedules' },
];
