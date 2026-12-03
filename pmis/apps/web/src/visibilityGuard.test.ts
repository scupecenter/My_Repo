import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const script = resolve(process.cwd(), '../../tools/check-register-visibility.mjs');

describe('register visibility guard (LH-6 step 1)', () => {
  it('prints the report and exits 0 without --strict', () => {
    const r = spawnSync('node', [script], { encoding: 'utf8' });
    expect(r.status).toBe(0);
    expect(r.stdout.length).toBeGreaterThan(0);
  });
  it('passes --strict while every method without a visible limit is on the baseline', () => {
    expect(spawnSync('node', [script, '--strict'], { encoding: 'utf8' }).status).toBe(0);
  });
});
