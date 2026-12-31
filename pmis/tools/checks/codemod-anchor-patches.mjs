#!/usr/bin/env node
// CON-01 codemod: rewrite data_reset_plan() text-anchor patches in a carrier
// migration into cat_reset_table_upsert(...) catalogue rows (99999991), the
// pattern check-catalogue-patches.mjs enforces for guarded names. Anchor
// patches stop upgrades: the anchor text exists only in the carrier's own
// history, not on an upgraded main. The catalogue row is idempotent in both
// fresh and upgrade order.
//
// Recognised shape (the 1097-style keep-list patch and its variants):
//   DO $$ DECLARE def text; BEGIN
//     def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
//     IF position('<new_table>' IN def) = 0 THEN
//       IF position('''<anchor>''' IN def) = 0 THEN RAISE ...; END IF;
//       def := replace(def, '''<anchor>''', '''<anchor>'', ''<new_table>''');
//       EXECUTE def;
//     END IF;
//   END $$;
// becomes
//   SELECT public.cat_reset_table_upsert('<new_table>', 'keep', NULL, NULL, 0, NULL, 'CON-01 codemod');
// Anything else that reads pg_get_functiondef is reported, never guessed.
// Usage: node codemod-anchor-patches.mjs [--write] <migration.sql>...
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const BLOCK = /DO \$\$[\s\S]*?pg_get_functiondef\('public\.data_reset_plan\(\)'::regprocedure\)[\s\S]*?END \$\$;/g;
const ADDED = /replace\(\s*def\s*,\s*'''(\w+)'''\s*,\s*'(.+)'\s*\)/g;

export function convertAnchorPatches(sql) {
  const converted = [];
  const unconverted = [];
  const out = sql.replace(BLOCK, (block) => {
    const tables = [];
    for (const m of block.matchAll(ADDED)) {
      // replacement text is ''anchor'', ''new1'', ''new2''... (SQL-escaped)
      const names = [...m[2].matchAll(/''(\w+)'/g)].map((t) => t[1]);
      tables.push(...names.filter((n) => n !== m[1]));
    }
    if (tables.length === 0) {
      unconverted.push(block.slice(0, 120));
      return block;
    }
    converted.push(...tables);
    return tables
      .map((t) => `SELECT public.cat_reset_table_upsert('${t}', 'keep', NULL, NULL, 0, NULL, 'CON-01 codemod: was a data_reset_plan anchor patch');`)
      .join('\n');
  });
  if (/pg_get_functiondef/.test(out.replace(/--[^\n]*/g, ' ')) && unconverted.length === 0) {
    unconverted.push('remaining pg_get_functiondef outside a recognised data_reset_plan block');
  }
  return { sql: out, converted, unconverted };
}

function main(argv) {
  const write = argv.includes('--write');
  const files = argv.filter((a) => a !== '--write');
  if (files.length === 0) {
    console.error('usage: codemod-anchor-patches.mjs [--write] <migration.sql>...');
    return 2;
  }
  let bad = 0;
  for (const file of files) {
    const { sql, converted, unconverted } = convertAnchorPatches(readFileSync(file, 'utf8'));
    console.log(`${file}: converted [${converted.join(', ')}]${unconverted.length ? ` UNCONVERTED ${unconverted.length}` : ''}`);
    if (unconverted.length) bad += 1;
    if (write && converted.length) writeFileSync(file, sql);
  }
  return bad ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
