// Self-test of check-pr-deletions.mjs (MRG-02): pure evaluation plus a real
// git fixture proving the merge-result comparison — a branch that drops
// files main gained after the branch point is caught, a declared deletion
// list passes, and a rename is not a deletion.
// Run: node --test pmis/tools/checks/check-pr-deletions.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { evaluateDeletions, MAX_UNDECLARED } from './check-pr-deletions.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-pr-deletions.mjs');
const six = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts'];

test('six undeclared deletions fail, five pass', () => {
  assert.equal(MAX_UNDECLARED, 5);
  assert.equal(evaluateDeletions(six, 'no deletions mentioned').ok, false);
  assert.equal(evaluateDeletions(six.slice(0, 5), '').ok, true);
});

test('deletions listed by exact path in the body pass at any count', () => {
  const body = `Removed files:\n${six.map((p) => `- ${p}`).join('\n')}`;
  const r = evaluateDeletions(six, body);
  assert.equal(r.ok, true);
  assert.deepEqual(r.undeclared, []);
});

test('a partial declaration still fails on the rest', () => {
  const r = evaluateDeletions([...six, 'g.ts'], '- a.ts\n');
  assert.equal(r.ok, false);
  assert.deepEqual(r.undeclared, six.slice(1).concat('g.ts'));
});

// --- git fixture -------------------------------------------------------------
function gitFixture() {
  const root = mkdtempSync(join(tmpdir(), 'pr-deletions-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'guard@test');
  git('config', 'user.name', 'guard');
  for (const name of six) writeFileSync(join(root, name), `${name}\n`);
  git('add', '-A');
  git('commit', '-qm', 'base');
  const branchPoint = git('rev-parse', 'HEAD');
  // main gains a file after the branch point.
  writeFileSync(join(root, 'main-only.ts'), 'main\n');
  git('add', '-A');
  git('commit', '-qm', 'main gains a file');
  const mainHead = git('rev-parse', 'HEAD');
  // The carrier deletes the six files and renames nothing yet.
  git('checkout', '-qb', 'carrier', branchPoint);
  for (const name of six) rmSync(join(root, name));
  git('add', '-A');
  git('commit', '-qm', 'carrier deletes six');
  // Simulate the merge result with conflicts resolved for the branch: the
  // merged tree also loses main-only.ts.
  git('checkout', '-qb', 'merge-result', mainHead);
  for (const name of [...six, 'main-only.ts']) rmSync(join(root, name));
  git('add', '-A');
  git('commit', '-qm', 'merge result favouring the branch');
  const mergeHead = git('rev-parse', 'HEAD');
  return { root, git, mainHead, mergeHead };
}

function runGuard(root, base, head, body) {
  const r = spawnSync(process.execPath, [SCRIPT, '--base', base, '--head', head], {
    cwd: root,
    env: { ...process.env, PR_BODY: body },
    encoding: 'utf8',
  });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('merge result deleting 6 files plus a main-only file fails undeclared', () => {
  const { root, mainHead, mergeHead } = gitFixture();
  try {
    const r = runGuard(root, mainHead, mergeHead, 'routine carrier');
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /7 total, 0 declared/);
    assert.match(r.out, /- main-only\.ts/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the same merge result passes when the body lists every deleted path', () => {
  const { root, mainHead, mergeHead } = gitFixture();
  try {
    const body = [...six, 'main-only.ts'].map((p) => `- ${p}`).join('\n');
    const r = runGuard(root, mainHead, mergeHead, body);
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /deletion guard ok/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a rename is not counted as a deletion', () => {
  const { root, git, mainHead } = gitFixture();
  try {
    git('checkout', '-qb', 'renamer', mainHead);
    mkdirSync(join(root, 'moved'));
    renameSync(join(root, 'a.ts'), join(root, 'moved/a.ts'));
    git('add', '-A');
    git('commit', '-qm', 'rename a.ts');
    const r = runGuard(root, mainHead, git('rev-parse', 'HEAD'), '');
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /0 total/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
