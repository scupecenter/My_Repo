import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { signIn } from '@/test/utils';

/** 8030 (AUTO-ACT): the admin switches of SMTP, Web Push and the jobs. All on by default (today's behaviour); only an admin changes them, with a reason and a version. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
type Cfg = { smtp: boolean; web_push: boolean; jobs: boolean; version: number; can_edit: boolean };

describe('Integration switches (setting integrations.switches)', () => {
  it('is all on by default, and an admin saves a change that a stale version, a missing reason and an unchanged value refuse', async () => {
    await signIn('pm');
    const cur = await api.get<Cfg>('/settings/integration-switches');
    expect(cur).toMatchObject({ smtp: true, web_push: true, jobs: true, can_edit: true });
    const put = (b: Record<string, unknown>, version = cur.version) => api.put<Cfg>('/settings/integration-switches', { version, body: { reason: 'Rules test', smtp: false, web_push: true, jobs: true, ...b } });
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
    const saved = await put({});
    expect(saved).toMatchObject({ smtp: false, web_push: true, jobs: true, version: cur.version + 1 });
    expect(await errCode(put({}, saved.version))).toBe('409:invalid_transition');
    const back = await put({ smtp: true }, saved.version);
    expect(back).toMatchObject({ smtp: true, web_push: true, jobs: true });
  }, T);

  it('a person without the settings right reads it but cannot change it', async () => {
    await signIn('engineer');
    const cur = await api.get<Cfg>('/settings/integration-switches');
    expect(cur.can_edit).toBe(false);
    expect(await errCode(api.put('/settings/integration-switches', { version: cur.version, body: { reason: 'Rules test', smtp: false, web_push: true, jobs: true } }))).toBe('403:action_forbidden');
  }, T);
});
