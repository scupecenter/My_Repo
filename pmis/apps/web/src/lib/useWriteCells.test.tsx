import { act, screen } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { useWriteCells } from './useWriteCells';
import type { WriteCellInput } from './writeCells';

/**
 * G3-1: the hook sends one PATCH per record through the single-cell save
 * path, every PATCH carrying the same bulk_action_id, and exposes undo.
 * (The MSW server + renderApp pattern is the repo's own hook-test pattern.)
 */
let hook: ReturnType<typeof useWriteCells> | null = null;

function Probe() {
  hook = useWriteCells('risks');
  return (
    <div>
      <span data-testid="max">{hook.maxCells}</span>
      <span data-testid="done">{hook.lastResult?.done ?? ''}</span>
      <span data-testid="can-undo">{hook.canUndo ? 'yes' : 'no'}</span>
    </div>
  );
}

const cells: WriteCellInput[] = [
  {
    record: { id: 'r1', version: 3, state: 'entry', allowed_actions: ['view', 'edit'], data: { name: 'Old' } },
    field: { code: 'name', field_type: 'text' },
    text: 'New',
  },
];

describe('useWriteCells', () => {
  it('patches the record with the shared bulk id and offers undo', async () => {
    await signIn('pm');
    const patched: Array<{ bulk: string; data: unknown; version: number }> = [];
    server.use(
      http.get(`${API_BASE}/settings/ui-features`, () =>
        HttpResponse.json({ sections: { grid_menus: { totals: true, paste_max_cells: 5000 } }, version: 1 }),
      ),
      http.patch(`${API_BASE}/registers/risks/records/r1`, async ({ request }) => {
        const body = (await request.json()) as { data: unknown; bulk_action_id: string };
        const version = 4 + patched.length;
        patched.push({ bulk: body.bulk_action_id, data: body.data, version });
        return HttpResponse.json({ id: 'r1', version, state: 'entry', data: body.data });
      }),
    );
    renderApp(<Probe />);
    expect(await screen.findByTestId('max')).toHaveTextContent('5000');
    let outcome: Awaited<ReturnType<NonNullable<typeof hook>['run']>> | undefined;
    await act(async () => {
      outcome = await hook!.run(cells);
    });
    expect(outcome?.status).toBe('done');
    expect(patched).toHaveLength(1);
    expect(patched[0]?.data).toEqual({ name: 'New' });
    expect(patched[0]?.bulk).toMatch(/^[0-9a-f-]{36}$/);
    expect(screen.getByTestId('done')).toHaveTextContent('1');
    expect(screen.getByTestId('can-undo')).toHaveTextContent('yes');
    let undo: Awaited<ReturnType<NonNullable<typeof hook>['undo']>>;
    await act(async () => {
      undo = await hook!.undo();
    });
    expect(undo?.done).toBe(1);
    expect(patched).toHaveLength(2);
    expect(patched[1]?.data).toEqual({ name: 'Old' });
    expect(patched[1]?.bulk).not.toBe(patched[0]?.bulk);
    expect(screen.getByTestId('can-undo')).toHaveTextContent('no');
  });
});
