import { describe, expect, it } from 'vitest';
import { api, type ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const errBody = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => e.problem.errors ?? []);

/** FR-6 step 3 (1117): one column of a kind locks and unlocks with a reason and step-up, behind the same switch as the record locks (carried from closed #1511). */
describe('record column locks (0.15.1117)', () => {
  it('locks and unlocks one column of a kind with a reason and step-up', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const cur = await api.get<{ version: number }>('/settings/record-locks');
    await api.put('/settings/record-locks', { version: cur.version, body: { enabled: true, excluded_kinds: [], reason: 'Draft check of the column locks' } });
    const before = await api.get<{ locks: unknown[]; columns: Record<string, string[]> }>('/settings/record-locks/columns');
    expect(before.locks).toEqual([]);
    expect(before.columns.site).toContain('name');
    expect(await errBody(api.put('/settings/record-locks/columns', { body: { kind: 'site', column: 'nope', locked: true, reason: 'Unknown column' } }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/column' })]));
    expect(await errBody(api.put('/settings/record-locks/columns', { body: { kind: 'site', column: 'name', locked: true, reason: 'x' } }))).toEqual(expect.arrayContaining([expect.objectContaining({ path: '/reason' })]));
    const on = await api.put<{ locks: { kind: string; column: string }[] }>('/settings/record-locks/columns', { body: { kind: 'site', column: 'name', locked: true, reason: 'Names are final' } });
    expect(on.locks).toEqual([expect.objectContaining({ kind: 'site', column: 'name' })]);
    expect(await errCode(api.put('/settings/record-locks/columns', { body: { kind: 'site', column: 'name', locked: true, reason: 'Again please' } }))).toBe('409:invalid_transition');
    expect((await api.put<{ locks: unknown[] }>('/settings/record-locks/columns', { body: { kind: 'site', column: 'name', locked: false, reason: 'Names open again' } })).locks).toEqual([]);
  });
});
