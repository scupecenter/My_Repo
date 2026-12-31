import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gateVerdict, REQUIRED_CONTEXTS } from '../src/settings/ci-gates';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312504_run02_ci_gates.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312504_run02_ci_gates/migration.sql'), 'utf8');

describe('RUN-02 CI gates', () => {
  it('the required set is exactly the owner eight; extras and gaps are named', () => {
    expect(REQUIRED_CONTEXTS).toHaveLength(8);
    expect(gateVerdict([...REQUIRED_CONTEXTS]).required_ok).toBe(true);
    const bad = gateVerdict([...REQUIRED_CONTEXTS.slice(1), 'Docker compose stack (build, start, restart)']);
    expect(bad.required_ok).toBe(false);
    expect(bad.missing_required).toEqual([REQUIRED_CONTEXTS[0]]);
    expect(bad.extra_required).toHaveLength(1);
    expect(bad.first_install_gates.map((g) => g.job)).toContain('Docker compose stack (build, start, restart)');
  });

  it('migration+mirror identical; indexes and OFF setting', () => {
    expect(mirror).toBe(sql);
    for (const needle of ['notifications_alert_rule_user_link_idx', 'ci.gates', '"enabled":false']) {
      expect(sql).toContain(needle);
    }
  });
});
