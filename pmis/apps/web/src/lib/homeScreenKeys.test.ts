import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

// Drift guard (review on #2116): the home_screen values listed in migration 4071 must be exactly
// 'default' + the key of every plain-route screen in the web navigation registry. Adding a nav
// screen without extending the migration (or renaming a key) fails this test.
const root = resolve(process.cwd(), '../../..'); // vitest runs in pmis/apps/web
const sql = readFileSync(`${root}/pmis/db/sql/202701021442_home_pref.sql`, 'utf8');
const nav = readFileSync(`${root}/pmis/apps/web/src/components/navItems.ts`, 'utf8');

const sqlKeys = (sql.match(/'home_screen', ARRAY\[([^\]]+)\]/)?.[1] ?? '')
  .match(/'([a-z_0-9.]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
const navKeys = [...nav.matchAll(/\{ key: '([a-z_0-9.]+)', to: '\//g)].map((m) => m[1]);

describe('home_screen keys vs navigation registry', () => {
  it('the migration lists default + every plain-route nav screen, nothing more', () => {
    expect(navKeys.length).toBe(67);
    expect(sqlKeys[0]).toBe('default');
    expect([...sqlKeys.slice(1)].sort()).toEqual([...navKeys].sort());
  });
});
