import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312505_run03_i18n_guard.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312505_run03_i18n_guard/migration.sql'), 'utf8');
const controller = readFileSync(
  join(root, 'apps/api/src/pmo-baseline/pmo-baseline.controller.ts'), 'utf8');

describe('RUN-03 raw keys and stale routes', () => {
  it('evm/settings is declared before evm/:site_id, so it cannot 422 as a site id', () => {
    expect(controller.indexOf('@Get("evm/settings")')).toBeGreaterThan(-1);
    expect(controller.indexOf('@Get("evm/settings")'))
      .toBeLessThan(controller.indexOf('@Get("evm/:site_id")'));
  });

  it('migration+mirror identical; guard setting OFF', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('i18n.guard');
    expect(sql).toContain('"enabled":false');
  });
});
