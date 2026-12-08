import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** The installer applies every numeric migration folder (0001 ... 1403 and later) in numeric order, the same set the test database setup applies. */
const ROOT = join(__dirname, '..', '..', '..');

describe('installer migration loops', () => {
  it('every loop of install-ubuntu.sh takes all numeric folders in order and nothing else', () => {
    const out = execFileSync('bash', [join(ROOT, 'tools', 'install', 'test-migration-glob.sh')], { encoding: 'utf8' });
    expect(out).toContain('ok:');
  });

  it('the repository has folders above 0999, so a leading-0 glob would skip real migrations', () => {
    const dirs = readdirSync(join(ROOT, 'apps', 'api', 'prisma', 'migrations'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && /^\d/.test(d.name))
      .map((d) => d.name);
    expect(dirs.some((n) => Number(n.slice(0, 4)) >= 1000)).toBe(true);
  });
});
