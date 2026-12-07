import { http, HttpResponse } from 'msw';
import { API_BASE as B } from '@/api/client';

/** GAP2-06..09 (migration 9120): advanced operations switches, all off by default. */
let config = {
  approval_quorum: { enabled: false, require_reason: true },
  vendor_sla: { enabled: false, auto_deductions: false, external_notify: false, scorecard_period: 'monthly' },
  document_review: { enabled: false, min_reviewers: 2, external_notify: false },
  incident_investigation: { enabled: false, require_capa_verification: true, external_notify: false },
};
let version = 1;
let policies: Record<string, unknown>[] = [];
const body = () => ({ config, version, can_edit: true, updated_at: null, policies });

export const advancedOpsHandlers = [
  http.post(`${B}/approval-quorum/policies`, async ({ request }) => {
    const b = (await request.json()) as Record<string, unknown>;
    const row = { ...b, id: (b.id as string) ?? `pol-${policies.length + 1}`, branch_key: 'main', currency: null };
    policies = [...policies.filter((p) => p.id !== row.id), row];
    return HttpResponse.json(row);
  }),
  http.get(`${B}/settings/advanced-ops`, () => HttpResponse.json(body())),
  http.put(`${B}/settings/advanced-ops`, async ({ request }) => {
    const b = (await request.json()) as { config: typeof config };
    config = b.config;
    version += 1;
    return HttpResponse.json(body());
  }),
];
