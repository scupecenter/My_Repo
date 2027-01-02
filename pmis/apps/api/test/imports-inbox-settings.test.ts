import { describe, expect, it, vi } from 'vitest';
import { ImportsSettingsService } from '../src/settings/imports-settings.service';

/** DEFECT-3253: the inbox controller routes must call real service methods (DI-7, DB door in #2937 migration 9449). */
const j = { enabled: true, min_score: 2, rules: [{ kind: 'site', words: ['site'] }], version: 7, updated_by: null };
const auth = { session: { authMethod: 'local' } } as never;

const make = (impl?: () => Promise<unknown>) => {
  const queryRaw = vi.fn(impl ?? (async () => [{ j }]));
  const requireAdmin = vi.fn(async () => undefined);
  const svc = new ImportsSettingsService({ tx: { $queryRaw: queryRaw } } as never, { requireAdmin } as never);
  return { svc, queryRaw, requireAdmin };
};

describe('imports inbox settings service', () => {
  it('getInbox reads imports_inbox_json and returns the version for the ETag', async () => {
    const { svc, queryRaw } = make();
    await expect(svc.getInbox()).resolves.toMatchObject({ enabled: true, version: 7, updated_by: null });
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('putInbox requires settings edit, validates the body and calls the definer door', async () => {
    const { svc, queryRaw, requireAdmin } = make();
    await expect(
      svc.putInbox(auth, '"7"', { reason: 'route uploads', enabled: false, min_score: 3, rules: [{ kind: 'user', words: ['engineer'] }] }),
    ).resolves.toMatchObject({ version: 7 });
    expect(requireAdmin).toHaveBeenCalledWith('settings', 'edit');
    expect(queryRaw).toHaveBeenCalledTimes(1);
  });

  it('putInbox rejects an invalid body before any database write', async () => {
    const { svc, queryRaw } = make();
    await expect(svc.putInbox(auth, '"7"', { reason: 'x', enabled: true, min_score: 99, rules: [] })).rejects.toBeTruthy();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('putInbox without If-Match is refused before the database write', async () => {
    const { svc, queryRaw } = make();
    await expect(
      svc.putInbox(auth, undefined, { reason: 'route uploads', enabled: true, min_score: 2, rules: [{ kind: 'site', words: ['site'] }] }),
    ).rejects.toMatchObject({ code: 'precondition_required' });
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
