import { describe, expect, it } from 'vitest';
import { BACKUP_CATALOGUE, backupDelete, backupObjects, backupStatus, backupSync } from './backup.js';

describe('backup mobile surface', () => {
  it('catalogue entry is tab 6, OFF, ar/en', () => {
    expect(BACKUP_CATALOGUE.tab).toBe(6);
    expect(BACKUP_CATALOGUE.default_enabled).toBe(false);
    expect(BACKUP_CATALOGUE.label_ar).toBeTruthy();
  });
  it('calls the activation doors and never a secret field', async () => {
    const calls: string[] = [];
    const api = {
      get: async <T>(p: string) => { calls.push(`GET ${p}`); return {} as T; },
      post: async <T>(p: string) => { calls.push(`POST ${p}`); return {} as T; },
      del: async <T>(p: string) => { calls.push(`DELETE ${p}`); return {} as T; },
    };
    await backupStatus(api);
    await backupObjects(api, 50, 100);
    await backupSync(api, 'weekly sync');
    await backupDelete(api, 'remove connector');
    expect(calls).toEqual([
      'GET /settings/backup/activation',
      'GET /settings/backup/activation/objects?limit=50&offset=100',
      'POST /settings/backup/activation/sync',
      'DELETE /settings/backup/activation',
    ]);
  });
});
