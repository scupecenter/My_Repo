import { http, HttpResponse } from 'msw';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import type { TaskDetail } from '@/api/types';
import { server } from '@/mocks/server';
import { taskIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { TaskCopyToSite } from './TaskCopyToSite';

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

describe('Copy to another site', () => {
  it('shows the dry run for a chosen site, writes the dates with the normal task save and lists the result', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const real = await api.get<TaskDetail>(`/tasks/${taskIdOf(0, 0)}`);
    const task = { ...real, planned_date: '2026-10-01', actual_start: null, actual_date: '2026-10-09', values: { note: 'copied' } } as TaskDetail;
    // the same task on the chosen site: editable, holding an older planned date
    const target = { ...real, id: 'tgt', version: 4, planned_date: '2026-09-01', actual_start: null, actual_date: null, values: {}, allowed_actions: [{ action: 'edit' }] };
    const sent: unknown[] = [];
    server.use(
      http.get(`${API_BASE}/sites/:id/tasks`, () => HttpResponse.json({ workflow_version: 1, stages: [{ code: 'S', name_en: 'S', tasks: [{ id: 'tgt', task_code: real.task_code, version: 4 }] }] })),
      http.get(`${API_BASE}/tasks/tgt`, () => HttpResponse.json(target)),
      http.patch(`${API_BASE}/tasks/tgt`, async ({ request }) => { sent.push({ if: request.headers.get('If-Match'), body: await request.json() }); return HttpResponse.json({ ...target, version: 5 }); }),
    );
    renderApp(<TaskCopyToSite task={task} open onClose={() => {}} />);
    expect(await screen.findByTestId('task-copy-fields')).toBeInTheDocument();
    expect(screen.getByTestId('task-copy-field-planned_date')).toBeChecked();
    // nothing chosen yet: nothing can be copied
    expect(screen.getByTestId('task-copy-submit')).toBeDisabled();
    await u.click(screen.getByTestId('task-copy-site'));
    await u.click((await screen.findAllByRole('option')).find((o) => !o.textContent?.startsWith(real.site_code))!);
    const row = (await screen.findAllByTestId(/^task-copy-row-/))[0]!;
    // the target already has a planned date: it is shown as replaced and not written until allowed
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'needs_overwrite'));
    expect(within(row).getByTestId(/^task-copy-line-/)).toHaveTextContent(/replaces existing: .*Plan/);
    expect(screen.getByTestId('task-copy-submit')).toBeDisabled();
    await u.click(screen.getByTestId('task-copy-overwrite'));
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'ready'));
    await u.click(screen.getByTestId('task-copy-submit'));
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'done'));
    expect(sent).toHaveLength(1);
    expect((sent[0] as { body: unknown }).body).toEqual({ planned_date: '2026-10-01', actual_date: '2026-10-09', values: { note: 'copied' } });
  });

  it('works per task type and instance number: instance 2 is matched only with instance 2 of the target site', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const real = await api.get<TaskDetail>(`/tasks/${taskIdOf(0, 0)}`);
    const task = { ...real, instance_no: 2, planned_date: '2026-10-01', values: {} } as TaskDetail;
    const target = { ...real, id: 'tgt2', version: 1, planned_date: null, actual_date: null, values: {}, allowed_actions: [{ action: 'edit' }] };
    const sent: unknown[] = [];
    server.use(
      // the target site has instance 1 only: no instance 2 to copy into
      http.get(`${API_BASE}/sites/:id/tasks`, () => HttpResponse.json({ workflow_version: 1, stages: [{ code: 'S', name_en: 'S', tasks: [{ id: 'tgt1', task_code: real.task_code, instance_no: 1, version: 1 }] }] })),
      http.patch(`${API_BASE}/tasks/:id`, async ({ request }) => { sent.push(await request.json()); return HttpResponse.json(target); }),
    );
    renderApp(<TaskCopyToSite task={task} open onClose={() => {}} />);
    await u.click(await screen.findByTestId('task-copy-site'));
    await u.click((await screen.findAllByRole('option')).find((o) => !o.textContent?.startsWith(real.site_code))!);
    const row = (await screen.findAllByTestId(/^task-copy-row-/))[0]!;
    await waitFor(() => expect(row).toHaveAttribute('data-status', 'missing'));
    expect(within(row).getByTestId(/^task-copy-line-/)).toHaveTextContent('no task #2 of this type');
    expect(screen.getByTestId('task-copy-submit')).toBeDisabled();
    expect(sent).toHaveLength(0);
  });
});
