import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { FieldForms } from '@/api/types';
import { FieldFormsPanel, formProblems } from '@/components/FieldFormsPanel';
import { renderApp, signIn, pickSelect } from '@/test/utils';

/** Visit checklists with a photo per item (migration 1507, contract 0.15.1507), on the offline field forms. */
const SITE = '11111111-1111-4111-8111-111111111111';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const KIND = { code: 'visit', name_en: 'Site visit', name_ar: 'زيارة موقع', enabled: true, signature: false, fields: [
  { key: 'fence', label_en: 'Fence intact', label_ar: 'السياج سليم', type: 'check' as const, required: false, options: [], photo: 'required' as const },
  { key: 'tower', label_en: 'Tower clean', label_ar: 'البرج نظيف', type: 'check' as const, required: true, options: [], photo: 'none' as const },
] };

async function seedKind() {
  await api.post('/__mock/step-up');
  const cur = await api.get<FieldForms>('/settings/field-forms');
  await api.put('/settings/field-forms', { version: cur.version, body: { forms: [KIND], reason: 'test' } });
}
afterEach(() => { vi.restoreAllMocks(); });

describe('formProblems for check items', () => {
  it('a required tick must be ticked, and a ticked item with a required photo needs one', () => {
    expect(formProblems(KIND, {}, null, '')).toEqual(['tower']);
    expect(formProblems(KIND, { tower: true }, null, '')).toEqual([]);
    expect(formProblems(KIND, { tower: true, fence: true }, null, '')).toEqual(['photo:fence']);
    expect(formProblems(KIND, { tower: true, fence: true }, null, '', { fence: JPG })).toEqual([]);
  });
});

describe('formProblems for KCP/Smart QC points (ISDP-05)', () => {
  const QC = { ...KIND, code: 'kcp', fields: [
    { key: 'anchor', label_en: 'Anchor', label_ar: '', type: 'check' as const, required: true, options: [], photo: 'required' as const,
      qc: { kind: 'kcp' as const, severity: 'critical' as const, on_fail: 'snag_ncr' as const, blocking: true } },
  ] };
  it('a failed point is answered but still needs its photo', () => {
    expect(formProblems(QC, {}, null, '')).toEqual(['anchor']);
    expect(formProblems(QC, { anchor: false }, null, '')).toEqual(['photo:anchor', 'anchor__comment']);
    expect(formProblems(QC, { anchor: false, anchor__comment: 'Loose' }, null, '', { anchor: JPG })).toEqual([]);
    expect(formProblems(QC, { anchor: true }, null, '', { anchor: JPG })).toEqual([]);
  });

  it('required quality links must be given as valid ids before queueing', () => {
    const linked = { ...QC, quality: { enabled: true, independent_approver: true, require_task: true, require_work_order: true, require_acceptance: true, decision_sla_days: 3, ai_draft_enabled: false, notify_on_submit: true, notify_on_decision: true } };
    const answers = { anchor: true };
    expect(formProblems(linked as never, answers, null, '', { anchor: JPG }, {}))
      .toEqual(['links:task_id', 'links:work_order_ref', 'links:acceptance_record_id']);
    expect(formProblems(linked as never, answers, null, '', { anchor: JPG },
      { task_id: 'not-an-id', work_order_ref: 'WO-1', acceptance_record_id: SITE })).toEqual(['links:task_id']);
    expect(formProblems(linked as never, answers, null, '', { anchor: JPG },
      { task_id: SITE, work_order_ref: 'WO-1', acceptance_record_id: SITE, rework_of_submission_id: SITE })).toEqual([]);
  });
});

describe('Checklist forms on the API', () => {
  it('saves a check item with a photo setting, and refuses a photo setting on another type', async () => {
    await signIn('pm');
    await seedKind();
    const cur = await api.get<FieldForms>('/settings/field-forms');
    expect(cur.forms[0]!.fields[0]).toMatchObject({ type: 'check', photo: 'required' });
    await expect(api.put('/settings/field-forms', { version: cur.version, body: { forms: [{ ...KIND, fields: [{ key: 'a_x', label_en: 'A', label_ar: '', type: 'text', required: false, options: [], photo: 'required' }] }], reason: 'test' } })).rejects.toMatchObject({ status: 422 });
  });

  it('a ticked item with a required photo needs it (422), a photo on an item that takes none is refused, and the photo is read back', async () => {
    await signIn('pm');
    await seedKind();
    const base = { form_code: 'visit', captured_at: new Date().toISOString() };
    await expect(api.post(`/sites/${SITE}/field-forms`, { body: { ...base, client_id: crypto.randomUUID(), answers: { tower: true, fence: true } } })).rejects.toMatchObject({ status: 422 });
    await expect(api.post(`/sites/${SITE}/field-forms`, { body: { ...base, client_id: crypto.randomUUID(), answers: { tower: true }, photos: { tower: JPG } } })).rejects.toMatchObject({ status: 422 });
    const ok = await api.post<{ id: string }>(`/sites/${SITE}/field-forms`, { body: { ...base, client_id: crypto.randomUUID(), answers: { tower: true, fence: true }, photos: { fence: JPG } } });
    const list = await api.get<{ items: { id: string; photo_keys?: string[] }[] }>(`/sites/${SITE}/field-forms`);
    expect(list.items.find((x) => x.id === ok.id)?.photo_keys).toEqual(['fence']);
    expect((await api.get<{ photo: string }>(`/field-forms/${ok.id}/photos/fence`)).photo).toBe(JPG);
  });
});

describe('Field forms panel with a checklist', () => {
  it('shows the tick and asks for the photo of a ticked item before it queues', async () => {
    await signIn('pm');
    await seedKind();
    const u = userEvent.setup();
    const queued: unknown[] = [];
    renderApp(<FieldFormsPanel siteId={SITE} online={false} onQueue={async (d) => { queued.push(d); return true; }} />, { route: '/field' });
    await pickSelect(u, await screen.findByTestId('field-form-kind'), 'visit');
    await u.click(screen.getByTestId('ff-tower'));
    await u.click(screen.getByTestId('ff-fence'));
    expect(await screen.findByTestId('ffp-fence')).toBeInTheDocument();
    expect(screen.queryByTestId('ffp-tower')).toBeNull();
    await u.click(screen.getByTestId('field-form-queue'));
    expect(await screen.findByTestId('ffe-fence')).toBeInTheDocument();
    expect(queued).toHaveLength(0);
  });
});

/** ISDP-05 audit fixes: the QC review in Field mode (points, photo evidence,
 *  approve/reject/rework, site report, AI draft) on the mock, an optional
 *  point skipped without an answer or a photo, a decision that persists,
 *  and the settings trap (quality on, no point) saving switched off. */
describe('KCP/Smart QC review (ISDP-05)', () => {
  const QC_KIND = {
    code: 'kcp_tower', name_en: 'Tower KCP', name_ar: 'نقاط تحكم البرج', enabled: true, signature: false,
    quality: { enabled: true, independent_approver: true, require_task: false, require_work_order: false, require_acceptance: false, decision_sla_days: 3, sample_rate_pct: 100, min_pass_rate_pct: 0, max_critical_failed: 0, ai_draft_enabled: true, notify_on_submit: true, notify_on_decision: true },
    fields: [
      { key: 'anchor', label_en: 'Anchor torque', label_ar: '', type: 'check' as const, required: true, options: [], photo: 'required' as const,
        qc: { kind: 'kcp' as const, severity: 'critical' as const, on_fail: 'snag_ncr' as const, blocking: true,
          measurement: { unit: 'Nm', min: 40, max: 60, required: true }, comment_required_on_fail: true,
          snag_type_code: 'TOWER_CW', snag_scope: 'CW' as const, ncr_stage: 'CW QC' as const, ncr_target_days: 14 } },
      { key: 'paint', label_en: 'Paint finish', label_ar: '', type: 'check' as const, required: false, options: [], photo: 'required' as const,
        qc: { kind: 'smart_qc' as const, severity: 'minor' as const, on_fail: 'snag' as const, blocking: false, optional: true,
          snag_type_code: 'PAINT_CW', snag_scope: 'CW' as const } },
    ],
  };

  it('an optional point is skipped, the review shows the photo, and a rework decision persists', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const cur = await api.get<FieldForms>('/settings/field-forms');
    await api.put('/settings/field-forms', { version: cur.version, body: { forms: [QC_KIND], reason: 'test' } });

    await signIn('engineer');
    const sent = await api.post<{ id: string; qc_points: number; qc_failed: number }>(`/sites/${SITE}/field-forms`, {
      body: { client_id: crypto.randomUUID(), form_code: 'kcp_tower', captured_at: new Date().toISOString(),
        answers: { anchor: false, anchor__measurement: 90, anchor__comment: 'Over-torqued' }, photos: { anchor: JPG } },
    });
    expect(sent).toMatchObject({ qc_points: 2, qc_failed: 1 });
    const state = await api.get<{ points: { key: string; result: string; status: string }[] }>(`/field-forms/${sent.id}/qc`);
    expect(state.points.find((x) => x.key === 'paint')).toMatchObject({ result: 'skipped', status: 'skipped' });
    expect(state.points.find((x) => x.key === 'anchor')).toMatchObject({ result: 'fail', status: 'pending' });
    // The executor does not decide their own point.
    await expect(api.post(`/field-forms/${sent.id}/qc-decision`, { body: { field_key: 'anchor', decision: 'reject', note: 'mine' } }))
      .rejects.toMatchObject({ status: 403 });

    await signIn('reviewer');
    const u = userEvent.setup();
    renderApp(<FieldFormsPanel siteId={SITE} online onQueue={async () => true} />, { route: '/field' });
    expect(await screen.findByTestId('field-qc-report')).toBeInTheDocument();
    await u.click(await screen.findByTestId(`field-form-qc-toggle-${sent.id}`));
    expect(await screen.findByTestId('field-qc-point-anchor')).toBeInTheDocument();
    expect(screen.getByTestId('field-qc-status-paint')).toHaveTextContent('Skipped');
    expect(screen.getByTestId('field-qc-approve-anchor')).toBeDisabled();
    await u.click(screen.getByTestId('field-qc-photo-anchor'));
    expect(await screen.findByTestId('field-qc-photo-img-anchor')).toHaveAttribute('src', JPG);
    expect(screen.getByTestId('field-qc-rework-anchor')).toBeDisabled();
    await u.type(screen.getByTestId('field-qc-note-anchor'), 'Redo the torque');
    await u.click(screen.getByTestId('field-qc-rework-anchor'));
    await vi.waitFor(() => expect(screen.getByTestId('field-qc-status-anchor')).toHaveTextContent('Rework'));
    const after = await api.get<{ points: { key: string; status: string; decision_note: string | null }[]; overall: { state: string } }>(`/field-forms/${sent.id}/qc`);
    expect(after.points.find((x) => x.key === 'anchor')).toMatchObject({ status: 'rework', decision_note: 'Redo the torque' });
    expect(after.overall.state).toBe('rework');
    const report = await api.get<{ total: number; rework: number; skipped: number }>(`/sites/${SITE}/field-forms/qc-report`);
    expect(report).toMatchObject({ total: 2, rework: 1, skipped: 1 });
    await u.click(screen.getByTestId('field-qc-ai-draft'));
    expect(await screen.findByTestId('field-qc-ai-draft-text')).toHaveTextContent('not a decision');
  });

  it('quality switched on with no control point saves switched off, keeping the settings', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const cur = await api.get<FieldForms>('/settings/field-forms');
    const orphan = { ...QC_KIND, code: 'orphan_qc', fields: [KIND.fields[1]] };
    const saved = await api.put<FieldForms>('/settings/field-forms', { version: cur.version, body: { forms: [orphan], reason: 'test' } });
    expect(saved.forms[0]!.quality).toMatchObject({ enabled: false, ai_draft_enabled: true });
  });
});
