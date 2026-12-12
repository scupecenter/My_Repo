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
const body = () => ({ config, version, can_edit: true, updated_at: null });

export const advancedOpsHandlers = [
  http.get(`${B}/settings/advanced-ops`, () => HttpResponse.json(body())),
  http.put(`${B}/settings/advanced-ops`, async ({ request }) => {
    const b = (await request.json()) as { config: typeof config };
    config = b.config;
    version += 1;
    return HttpResponse.json(body());
  }),
];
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
const body = () => ({ config, version, can_edit: true, updated_at: null });

let stampSeq = 0;
const stamps: Record<string, unknown>[] = [];

export const advancedOpsHandlers = [
  http.post(`${B}/document-review/compare`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; compare_file_id: string };
    return HttpResponse.json({
      id: 'review-1', file_id: b.file_id, compare_file_id: b.compare_file_id, same_slot: true,
      metadata_diff: {
        version: { from: 2, to: 1 }, original_name: { from: 'plan-v2.pdf', to: 'plan-v1.pdf' },
        size_bytes: { from: 2000, to: 1000 }, sha256_changed: true,
        mime_type: { from: 'application/pdf', to: 'application/pdf' },
      },
      redlines: [{ type: 'added', text: 'concrete' }, { type: 'removed', text: 'steel' }],
      added_words: 1, removed_words: 1, text_available: true,
      created_by: 'user-pm', created_at: '2026-12-07T10:00:00Z',
    });
  }),
  http.post(`${B}/document-review/stamps`, async ({ request }) => {
    const b = (await request.json()) as { file_id: string; stamp_type: string; note?: string; round?: number };
    if (b.stamp_type === 'approved' && b.file_id === 'own-file') {
      return HttpResponse.json({ type: 'about:blank', status: 422, code: 'validation_failed', title: 'A value is not allowed.' }, { status: 422 });
    }
    stampSeq += 1;
    const stamp = {
      id: `stamp-${stampSeq}`, file_id: b.file_id, review_id: null, reviewer_id: 'user-pm',
      stamp_type: b.stamp_type, note: b.note ?? null, position: {}, round: b.round ?? 1,
      created_at: '2026-12-07T10:00:00Z',
    };
    stamps.push(stamp);
    const items = stamps.filter((x) => x.file_id === b.file_id);
    return HttpResponse.json({
      stamp,
      summary: {
        file_id: b.file_id, min_reviewers: 2,
        approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
        rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
        state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
      },
      min_reviewers: 2,
    });
  }),
  http.get(`${B}/document-review/files/:fileId/stamps`, ({ params }) => {
    const items = stamps.filter((x) => x.file_id === params.fileId);
    return HttpResponse.json({
      file_id: params.fileId, min_reviewers: 2,
      approved_reviewers: items.filter((x) => x.stamp_type === 'approved').length,
      rejected_reviewers: items.filter((x) => x.stamp_type === 'rejected').length,
      state: items.some((x) => x.stamp_type === 'rejected') ? 'rejected' : 'pending', items,
    });
  }),
  http.get(`${B}/settings/advanced-ops`, () => HttpResponse.json(body())),
  http.put(`${B}/settings/advanced-ops`, async ({ request }) => {
    const b = (await request.json()) as { config: typeof config };
    config = b.config;
    version += 1;
    return HttpResponse.json(body());
  }),
];
