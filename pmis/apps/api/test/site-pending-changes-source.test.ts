import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** DAY1-4: the door exists, is read only and goes through the register list (same region rules). Source text, no database. */
const src = (f: string) => readFileSync(join(__dirname, '..', 'src', 'sites', f), 'utf8');
describe('GET /sites/:id/pending-changes', () => {
  it('is a read-only door that checks the site and reads change_control', () => {
    expect(src('sites.controller.ts')).toMatch(/@Get\(':id\/pending-changes'\)/);
    const s = src('sites.service.ts');
    const body = s.slice(s.indexOf('async pendingChanges'), s.indexOf('POST /sites/{id}/change-proposals'));
    expect(body).toContain("requireRegions('sites', 'view')");
    expect(body).toContain("listRecords(auth, 'change_control'");
    expect(body).not.toMatch(/\$executeRaw|INSERT|UPDATE /);
  });
});
