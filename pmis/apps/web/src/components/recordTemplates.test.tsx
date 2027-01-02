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

describe('field defaults per record type and portfolio inheritance (mock API, 10501)', () => {
  it('per-type and register-wide defaults coexist; the chain resolves; archiving a default suggests an alternative', async () => {
    await signIn('pm');
    const wide = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'contracts', name: 'Wide', data: { remark: 'wide' } } });
    const typed = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'contracts', name: 'Typed', record_type: 'pr', data: { remark: 'typed' } } });
    const same = await api.post<{ id: string }>('/record-templates', { body: { register_key: 'contracts', name: 'Same', record_type: 'pr', data: { remark: 'same' } } });
    expect((await api.post<{ default_record_type: string | null }>(`/record-templates/${typed.id}/default`)).default_record_type).toBe('pr');
    expect((await api.post<{ default_record_type: string | null }>(`/record-templates/${wide.id}/default`, { body: { record_type: null } })).default_record_type).toBeNull();
    const resolved = await api.get<{ chain: { source: string }[]; resolved: { source: string; template_id: string } }>('/record-templates/resolved-default', { query: { register_key: 'contracts', record_type: 'pr' } });
    expect(resolved.chain.map((e) => e.source)).toEqual(['user_type', 'user_register']);
    expect(resolved.resolved).toMatchObject({ source: 'user_type', template_id: typed.id });
    const archived = await api.post<{ was_default: boolean; suggested_alternative: { id: string } | null; no_alternative: boolean }>(`/record-templates/${typed.id}/archive`);
    expect(archived.was_default).toBe(true);
    expect(archived.suggested_alternative?.id).toBe(same.id);
    expect(archived.no_alternative).toBe(false);
    await api.post(`/record-templates/${same.id}/default`, { body: { record_type: 'pr' } });
    const cleared = await api.post<{ record_type: string | null; template_id: string | null }>('/record-templates/clear-default', { body: { register_key: 'contracts', record_type: 'pr' } });
    expect(cleared).toMatchObject({ record_type: 'pr', template_id: same.id });
    const applied = await api.post<{ use_count: number | null }>('/record-templates/applied', { body: { register_key: 'contracts', record_type: null, source: 'user_register', template_id: wide.id } });
    expect(applied.use_count).toBe(1);
  });

  it('portfolio default by an admin only, inherited below the project default', async () => {
    await signIn('engineer');
    expect(await code(api.post('/record-templates/portfolio-default', { body: { register_key: 'contracts', record_type: 'pr', data: { remark: 'x' }, reason: 'std' } }))).toBe('403:forbidden');
    await signIn('pm');
    const pd = await api.post<{ scope: string; inherited: boolean }>('/record-templates/portfolio-default', { body: { register_key: 'contracts', record_type: 'pr', data: { remark: 'Portfolio standard' }, reason: 'Portfolio standard' } });
    expect(pd).toMatchObject({ scope: 'record_type', inherited: true });
    const got = await api.get<{ data: Record<string, unknown> }>('/record-templates/portfolio-default', { query: { register_key: 'contracts', record_type: 'pr' } });
    expect(got.data).toEqual({ remark: 'Portfolio standard' });
    const resolved = await api.get<{ resolved: { source: string } }>('/record-templates/resolved-default', { query: { register_key: 'contracts', record_type: 'pr' } });
    expect(resolved.resolved.source).toBe('user_register');
    await api.post('/record-templates/clear-default', { body: { register_key: 'contracts', record_type: null } });
    const inherited = await api.get<{ resolved: { source: string; inherited?: boolean } }>('/record-templates/resolved-default', { query: { register_key: 'contracts', record_type: 'pr' } });
    expect(inherited.resolved).toMatchObject({ source: 'portfolio', inherited: true });
    await api.post('/record-templates/portfolio-default/clear', { body: { register_key: 'contracts', record_type: 'pr', reason: 'no longer' } });
    expect(await api.get('/record-templates/portfolio-default', { query: { register_key: 'contracts', record_type: 'pr' } })).toBeNull();
  });
});
