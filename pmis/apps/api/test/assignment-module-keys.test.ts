import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Gap 33: every way an assignment row is made or changed refuses a module key that names no module. File checks only, no database. */
const src = (f: string) => readFileSync(join(__dirname, '..', 'src', f), 'utf8');
const svc = src('assignments/assignments.service.ts');
const helper = src('permissions/custom-modules.ts');

describe('assignment module keys (gap 33)', () => {
  it('tryAssign and tryUpdate refuse unknown keys with unknown_module before calling the database', () => {
    const assign = svc.slice(svc.indexOf('private async tryAssign'), svc.indexOf('idm_assign('));
    expect(assign).toContain('unknownModuleKeys(this.db, r.modules)');
    expect(assign).toContain("code: 'unknown_module'");
    const update = svc.slice(svc.indexOf('private async tryUpdate'), svc.indexOf('idm_update_assignment('));
    expect(update).toContain('unknownModuleKeys(this.db, p.module_keys)');
    expect(update).toContain("code: 'unknown_module'");
  });

  it('the helper matches on the part before the first dot, like the database, and reads built-in and custom modules', () => {
    expect(helper).toContain("k.split('.')[0]");
    expect(helper).toContain('TOP_LEVEL_KEYS.has(top)');
    expect(helper).toContain('custom.has(top)');
  });

  it('the report is read only and needs the admin.users view', () => {
    const fn = svc.slice(svc.indexOf('async unknownModules'), svc.indexOf('/** GET /assignments: the by-role view'));
    expect(fn).toContain("requireModuleView(auth, 'admin.users')");
    expect(fn).not.toMatch(/INSERT|UPDATE |DELETE/);
  });
});
