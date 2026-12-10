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

describe('shared record templates (ENG-9b, mock API)', () => {
  it('stay off by default, an administrator saves and hides one with a reason, everyone reads it once on', async () => {
    await signIn('pm');
    const sec = await api.get<{ sections: Record<string, unknown>; version: number }>('/settings/ui-features');
    expect((sec.sections as { shared_templates?: { enabled: boolean } }).shared_templates).toEqual({ enabled: false });
    const body = { register_key: 'procurement', name: 'Std', record_type: 'pr', data: { note: 'x' }, reason: 'Standard request' };
    const made = await api.post<{ id: string; shared: boolean }>('/record-templates/shared', { body });
    expect(made.shared).toBe(true);
    expect((await api.get<{ items: unknown[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items).toEqual([]);
    await api.put('/settings/ui-features', { body: { sections: { shared_templates: { enabled: true } }, reason: 'Turn on' }, headers: { 'If-Match': String(sec.version) } });
    expect((await api.get<{ items: unknown[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items).toHaveLength(1);
    expect(await code(api.post('/record-templates/shared', { body: { ...body, reason: '' } }))).toBe('422:validation_failed');
    expect(await code(api.post('/record-templates/shared', { body }))).toBe('409:duplicate');
    await signIn('engineer');
    expect((await api.get<{ items: unknown[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items).toHaveLength(1);
    expect(await code(api.post('/record-templates/shared', { body: { ...body, name: 'Other' } }))).toBe('403:action_forbidden');
    await signIn('pm');
    await api.post(`/record-templates/shared/${made.id}/archive`, { body: { reason: 'Not needed' } });
    expect((await api.get<{ items: unknown[] }>('/record-templates/shared', { query: { register_key: 'procurement' } })).items).toEqual([]);
  });
});
