#!/usr/bin/env node
// Self-test for check-register-visibility.mjs on a synthetic tree: a guarded method passes, an unguarded one
// fails --strict, a comment mentioning register_records is not a read, a stale baseline entry fails, and a
// baseline entry without a reason fails. Run: node pmis/tools/test-check-register-visibility.mjs
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const CHECK = new URL('./check-register-visibility.mjs', import.meta.url).pathname;
const tmp = mkdtempSync(join(tmpdir(), 'reg-vis-'));
const root = join(tmp, 'src');
mkdirSync(root, { recursive: true });
const baseline = join(tmp, 'baseline.json');
const run = (args = []) => spawnSync('node', [CHECK, `--root=${root}`, `--baseline=${baseline}`, ...args], { encoding: 'utf8' });
const expect = (cond, label, out) => { if (!cond) { console.error(`FAIL (${label}):\n${out}`); process.exit(1); } };

try {
  writeFileSync(join(root, 'a.service.ts'), `
export class A {
  // read inline from register_records in a comment is not a read
  async guarded() {
    const regs = await this.access.requireRegions('sites', 'view');
    return this.db.tx.$queryRaw\`SELECT * FROM register_records r WHERE r.region_id = ANY(\${regs}::int[])\`;
  }
  async helper() {
    const v = await this.vis('invoices', 'r');
    return this.db.tx.$queryRaw\`SELECT * FROM register_records r WHERE \${v}\`;
  }
}
`);
  writeFileSync(baseline, '[]\n');
  let r = run(['--strict']);
  expect(r.status === 0, 'guarded + helper + comment passes strict', r.stdout + r.stderr);

  writeFileSync(join(root, 'b.service.ts'), `
export class B {
  async open() {
    return this.db.tx.$queryRaw\`SELECT * FROM register_records\`;
  }
}
`);
  r = run(['--strict']);
  expect(r.status === 1 && r.stdout.includes('NEW methods'), 'unguarded method fails strict', r.stdout + r.stderr);

  writeFileSync(baseline, JSON.stringify([{ key: 'b.service.ts#open', reason: '' }]) + '\n');
  r = run(['--strict']);
  expect(r.status === 1 && r.stdout.includes('without a recorded reason'), 'reasonless baseline entry fails strict', r.stdout + r.stderr);

  writeFileSync(baseline, JSON.stringify([{ key: 'b.service.ts#open', reason: 'synthetic proof' }]) + '\n');
  r = run(['--strict']);
  expect(r.status === 0, 'baselined method with reason passes strict', r.stdout + r.stderr);

  writeFileSync(baseline, JSON.stringify([
    { key: 'b.service.ts#open', reason: 'synthetic proof' },
    { key: 'gone.service.ts#gone', reason: 'stale' },
  ]) + '\n');
  r = run(['--strict']);
  expect(r.status === 1 && r.stdout.includes('Stale baseline'), 'stale baseline entry fails strict', r.stdout + r.stderr);

  console.log('check-register-visibility self-test: ok');
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
