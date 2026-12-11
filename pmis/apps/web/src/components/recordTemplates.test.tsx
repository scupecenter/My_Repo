import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

const code = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);

describe('personal record templates (mock API)', () => {
  it('save, list, unique name, plain values only, hide; another person sees none', async () => {
    await signIn('pm');
    const made = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'procurement', name: 'Weekly', record_type: 'pr', data: { remark: 'x', qty: 2 } } });
    expect((await api.get<{ items: { id: string }[] }>('/record-templates', { query: { register_key: 'procurement' } })).items.map((x) => x.id)).toEqual([made.id]);
    expect(await code(api.post('/record-templates', { body: { register_key: 'procurement', name: 'weekly', data: {} } }))).toBe('409:duplicate');
    expect(await code(api.post('/record-templates', { body: { register_key: 'procurement', name: 'n', data: { a: { b: 1 } } } }))).toBe('422:validation_failed');
    await signIn('engineer');
    expect((await api.get<{ items: unknown[] }>('/record-templates', { query: { register_key: 'procurement' } })).items).toEqual([]);
    expect(await code(api.post(`/record-templates/${made.id}/archive`))).toBe('404:not_found');
    await signIn('pm');
    await api.post(`/record-templates/${made.id}/archive`);
    expect((await api.get<{ items: unknown[] }>('/record-templates', { query: { register_key: 'procurement' } })).items).toEqual([]);
  });
});

describe('field defaults (mock API, 10031)', () => {
  it('my default: set, switch, clear; hide revokes; project default by an admin only', async () => {
    await signIn('pm');
    const a = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'procurement', name: 'A', data: { remark: 'a' } } });
    const b = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'procurement', name: 'B', data: { remark: 'b' } } });
    await signIn('engineer');
    expect(await code(api.post(`/record-templates/${a.id}/default`))).toBe('404:not_found');
    await signIn('pm');
    expect((await api.post<{ is_default: boolean }>(`/record-templates/${a.id}/default`)).is_default).toBe(true);
    expect((await api.post<{ is_default: boolean }>(`/record-templates/${b.id}/default`)).is_default).toBe(true);
    const list = (await api.get<{ items: { id: string; is_default?: boolean }[] }>('/record-templates', { query: { register_key: 'procurement' } })).items;
    expect(list.find((x) => x.id === a.id)?.is_default).toBe(false);
    expect(list.find((x) => x.id === b.id)?.is_default).toBe(true);
    await api.post(`/record-templates/${b.id}/archive`);
    const after = (await api.get<{ items: { id: string; is_default?: boolean }[] }>('/record-templates', { query: { register_key: 'procurement' } })).items;
    expect(after.map((x) => x.id)).toEqual([a.id]);
    expect(after[0].is_default).toBe(false);
    await signIn('engineer');
    expect(await code(api.post('/record-templates/project-default', { body: { register_key: 'procurement', data: { remark: 'x' }, reason: 'std' } }))).toBe('403:forbidden');
    await signIn('pm');
    const pd = await api.post<{ register_key: string }>('/record-templates/project-default', { body: { register_key: 'procurement', record_type: 'pr', data: { remark: 'Project standard' }, reason: 'Project standard' } });
    expect(pd.register_key).toBe('procurement');
    const got = await api.get<{ register_key: string; data: Record<string, unknown> }>('/record-templates/project-default', { query: { register_key: 'procurement' } });
    expect(got.data).toEqual({ remark: 'Project standard' });
    await api.post('/record-templates/project-default/clear', { body: { register_key: 'procurement', reason: 'no longer' } });
    expect(await api.get('/record-templates/project-default', { query: { register_key: 'procurement' } })).toBeNull();
  });
});
