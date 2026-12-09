import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import type { InsertInput, TaskInsertResult } from '@/api/workflowEditor';
import { api } from '@/api/client';
import { resetWorkflowEditorMock } from '@/mocks/handlers.workflowEditor';
import { renderApp, signIn } from '@/test/utils';
import { StudioAdd } from './settings/studio/StudioAdd';
import type { Ctx } from './settings/studio/studioCtx';
import type { StudioSel } from './settings/studio/studioModel';

/**
 * R-G2: a task added to a published workflow must reach the open sites.
 * The Studio's AddTask carries `add_to_open_sites` from a checkbox that is
 * on by default on a published version and hidden on a draft; the insert
 * payload must carry the flag. Rendered at component level with a fabricated
 * Ctx because the Studio gates the add screen behind a draft (Studio.tsx).
 */
const REASON = 'The owner asked for it';
type U = ReturnType<typeof userEvent.setup>;

function makeCtx(isDraft: boolean, onInsert: (input: InsertInput) => void): Ctx {
  const milestones = [
    { code: 'MS1', name_en: 'Site Release', name_ar: 'إصدار الموقع', is_active: true },
    { code: 'MS2', name_en: 'PRE-CW Completion', name_ar: 'اكتمال ما قبل الأعمال المدنية', is_active: true },
  ];
  const placements = [
    { task_code: 'A1', stage_code: 'MS1', sort_order: 10, name_en: 'SAR', is_active: true },
    { task_code: 'A2', stage_code: 'MS1', sort_order: 20, name_en: 'TSSR', is_active: true },
    { task_code: 'B1', stage_code: 'MS2', sort_order: 10, name_en: 'PR email', is_active: true },
  ];
  const fake = {
    v: { version: isDraft ? 2 : 1, status: isDraft ? 'draft' : 'published', version_etag: 1, placements, milestones, gates: [] },
    etag: 1, placements, milestones, gates: [],
    can: { edit: true, struct: true, why: null, busy: false },
    W: {
      insertTask: {
        mutate: (input: InsertInput, opts?: { onSuccess?: (r: TaskInsertResult) => void | Promise<void>; onError?: (e: unknown) => void }) => {
          onInsert(input);
          void opts?.onSuccess?.({ task_code: input.code, version: { version_etag: 2 } } as unknown as TaskInsertResult);
        },
      },
    },
    askReason: (a: { run: (reason: string, cb: { onSuccess: () => void; onError: (e: unknown) => void }) => void }) =>
      a.run(REASON, { onSuccess: () => undefined, onError: () => undefined }),
    nm: (x: { name_en?: string; name_ar?: string | null }) => x.name_en ?? '',
    sw: new Map(), baseSw: null, totals: [], edited: new Set<string>(),
    select: () => undefined, isDraft, canCols: true, addColumn: () => undefined,
  };
  return fake as unknown as Ctx;
}

async function fillAndSubmit(u: U, code: string) {
  await u.type(await screen.findByTestId('studio-add-code'), code);
  await u.type(screen.getByTestId('studio-add-en'), 'Site photos');
  await u.click(screen.getByTestId('studio-add-sla-none'));
  await u.type(screen.getByTestId('studio-add-sla-none-reason'), 'Information step, no clock');
  await u.click(await screen.findByTestId('studio-add-submit'));
}

describe('Studio AddTask: add to open sites (R-G2)', () => {
  beforeEach(async () => {
    resetWorkflowEditorMock();
    await signIn('pm');
    await api.post('/__mock/step-up');
  });

  it('on a published version the box is on by default and the insert payload carries add_to_open_sites: true', async () => {
    const u = userEvent.setup();
    const payloads: InsertInput[] = [];
    const added: StudioSel[] = [];
    renderApp(<StudioAdd c={makeCtx(false, (p) => payloads.push(p))} tab="task" onTab={() => undefined} onClose={() => undefined} onAdded={(s) => added.push(s)} />);
    expect(await screen.findByTestId('studio-add-open-sites')).toBeChecked();
    await fillAndSubmit(u, 'NEW9');
    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ code: 'NEW9', add_to_open_sites: true });
    await waitFor(() => expect(added).toContainEqual({ kind: 'task', code: 'NEW9' }));
  }, 60_000);

  it('on a published version unchecking the box sends add_to_open_sites: false', async () => {
    const u = userEvent.setup();
    const payloads: InsertInput[] = [];
    renderApp(<StudioAdd c={makeCtx(false, (p) => payloads.push(p))} tab="task" onTab={() => undefined} onClose={() => undefined} onAdded={() => undefined} />);
    await u.click(await screen.findByTestId('studio-add-open-sites'));
    expect(screen.getByTestId('studio-add-open-sites')).not.toBeChecked();
    await fillAndSubmit(u, 'NEW8');
    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ code: 'NEW8', add_to_open_sites: false });
  }, 60_000);

  it('on a draft the box is hidden and the insert payload carries add_to_open_sites: false', async () => {
    const u = userEvent.setup();
    const payloads: InsertInput[] = [];
    renderApp(<StudioAdd c={makeCtx(true, (p) => payloads.push(p))} tab="task" onTab={() => undefined} onClose={() => undefined} onAdded={() => undefined} />);
    expect(await screen.findByTestId('studio-add-task')).toBeInTheDocument();
    expect(screen.queryByTestId('studio-add-open-sites')).toBeNull();
    await fillAndSubmit(u, 'NEW7');
    await waitFor(() => expect(payloads).toHaveLength(1));
    expect(payloads[0]).toMatchObject({ code: 'NEW7', add_to_open_sites: false });
  }, 60_000);
});
