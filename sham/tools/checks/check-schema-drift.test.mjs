// Self-test of check-schema-drift.mjs: builds a tiny fixture tree and runs
// the gate on it. Run: node --test tools/checks/check-schema-drift.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-schema-drift.mjs');

const SCHEMA = `
enum Status {
  open
  closed @map("shut")
  @@map("status_kind")
}
model Widget {
  id         String   @id @db.Uuid
  state      Status
  created_at DateTime @default(now())
  parts      Part[]
  @@map("widgets")
}
model Part {
  id        String @id @db.Uuid
  widget_id String @db.Uuid
  widget    Widget @relation(fields: [widget_id], references: [id])
  @@map("parts")
}
`;
const MIGRATIONS = {
  '0001_init': `CREATE TYPE status_kind AS ENUM ('open');
CREATE TABLE widgets (id uuid PRIMARY KEY, state status_kind, old_name text);
CREATE TABLE parts (id uuid PRIMARY KEY, widget_id uuid);
`,
  '0002_more': `ALTER TYPE status_kind ADD VALUE IF NOT EXISTS 'shut';
ALTER TABLE widgets RENAME COLUMN old_name TO created_at;
`,
};

function run({ schema = SCHEMA, migrations = MIGRATIONS, src = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'schemadrift-'));
  mkdirSync(join(root, 'sham/apps/api/prisma'), { recursive: true });
  writeFileSync(join(root, 'sham/apps/api/prisma/schema.prisma'), schema);
  for (const [name, sql] of Object.entries(migrations)) {
    mkdirSync(join(root, 'sham/apps/api/prisma/migrations', name), { recursive: true });
    writeFileSync(join(root, 'sham/apps/api/prisma/migrations', name, 'migration.sql'), sql);
  }
  for (const [name, text] of Object.entries(src)) {
    const file = join(root, 'sham/apps/api/src', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, SCHEMA_DRIFT_ROOT: root }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

test('models, columns and enum values the migrations create pass', () => {
  const r = run();
  assert.equal(r.code, 0, r.out);
});

test('a model column no migration creates fails', () => {
  const r = run({ schema: SCHEMA.replace('created_at', 'updated_at') });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /Widget\.updated_at/);
});

test('an enum value no migration creates fails', () => {
  const r = run({ schema: SCHEMA.replace('closed @map("shut")', 'closed') });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /enum Status value 'closed'/);
});

test('the pool and $on guards: code fails, an explanatory comment passes', () => {
  const comment = run({
    src: { 'db/db.service.ts': '// pool size is the pg Pool max (a connection_limit parameter is ignored); $on exists in Prisma 7\n' },
  });
  assert.equal(comment.code, 0, comment.out);

  for (const [name, text, pattern] of [
    ['db/a.ts', "const url = base + '?connection_limit=5';\n", /connection_limit in code/],
    ['db/b.ts', 'export function withPoolSize(url, n) { return url; }\n', /withPoolSize is back/],
    ['db/c.ts', '// $on was removed in Prisma 7, so no handler\n', /claims \$on was removed/],
  ]) {
    const r = run({ src: { [name]: text } });
    assert.notEqual(r.code, 0, name);
    assert.match(r.out, pattern);
  }
});
