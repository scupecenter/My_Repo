import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

/** U-03 step 1: the notification-writer guard is run for real against a seeded tree (pmis/db/sql plus the baseline list); every case is the exit code and the message of the script, not a scan of its source. */
const SCRIPT = resolve(__dirname, '../../../tools/checks/check-notify-writer.sh');
const roots: string[] = [];
afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

function tree(files: Record<string, string>, baseline: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'u03-guard-'));
  roots.push(root);
  mkdirSync(join(root, 'pmis/db/sql'), { recursive: true });
  mkdirSync(join(root, 'pmis/tools/checks'), { recursive: true });
  for (const [n, body] of Object.entries(files)) writeFileSync(join(root, 'pmis/db/sql', n), body);
  writeFileSync(join(root, 'pmis/tools/checks/notify-writer-baseline.txt'), baseline.map((b) => `${b}\n`).join(''));
  return root;
}
const run = (root: string) => spawnSync('bash', [SCRIPT], { cwd: root, encoding: 'utf8' });

describe('check-notify-writer (U-03 step 1)', () => {
  it('passes a tree whose migrations only call notify()', () => {
    const r = run(tree({ '5000_ok.sql': "SELECT notify('x_kind', 'task', gen_random_uuid(), ARRAY[]::uuid[], 'T');" }, []));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('notify writer ok');
  });

  it('fails a new migration that inserts into notifications directly, and names it', () => {
    const r = run(tree({ '5001_bad.sql': "INSERT INTO notifications (user_id, kind, title) VALUES (gen_random_uuid(), 'k', 't');" }, []));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('direct insert into notifications: 5001_bad.sql');
  });

  it('also catches the public. form and mixed case', () => {
    const r = run(tree({ '5002_a.sql': 'insert into public.notifications(user_id) values (null);', '5003_b.sql': 'Insert  Into notifications (user_id) values (null);' }, []));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('5002_a.sql');
    expect(r.stdout).toContain('5003_b.sql');
  });

  it('lets a legacy file in the baseline and a reviewed file with notify-direct-ok through', () => {
    const r = run(
      tree(
        {
          '0100_legacy.sql': 'INSERT INTO notifications (user_id) VALUES (null);',
          '5004_reviewed.sql': '-- notify-direct-ok: bulk backfill, no recipients\nINSERT INTO notifications (user_id) VALUES (null);',
        },
        ['0100_legacy.sql'],
      ),
    );
    expect(r.status).toBe(0);
  });

  it('fails when a baseline entry names a file that no longer exists', () => {
    const r = run(tree({ '5005_ok.sql': 'SELECT 1;' }, ['0200_gone.sql']));
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('baseline entry for a missing file, remove it: 0200_gone.sql');
  });
});
