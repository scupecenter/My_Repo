#!/usr/bin/env node
// ARC-04 safe codemod: rewrite pmis_* alias role names to their sham_* names
// in migration SQL of an open carrier, so a definer body never compares
// current_user with an alias literal and grants never name a retired role.
// Safe by construction: only the four known alias roles, only as a quoted
// literal ('pmis_definer'), a double-quoted identifier ("pmis_definer") or a
// bare role word after TO/FROM/OWNER TO/ROLE. Comment-only lines, other identifiers
// (pmis_definer_extra, my_pmis_definer), string contents that merely contain
// the name, and already-renamed sham_* names are untouched. Dry-run by
// default: prints file:line changes and writes nothing; --write applies.
// Usage: node codemod-alias-roles.mjs [--write|--check] <file.sql|dir>... (--check exits 1 when any alias remains)
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALIAS_ROLES = ['definer', 'reset_owner', 'identity_owner', 'migrator'];

/** Pure: returns { text, changes: [{line, from, to}] } for one SQL text. */
export function codemodAliasRoles(sql) {
  const changes = [];
  const lines = sql.split('\n').map((line, i) => {
    if (/^\s*--/.test(line)) return line; // comment-only line: never rewrite
    let out = line;
    for (const role of ALIAS_ROLES) {
      const from = `pmis_${role}`;
      const to = `sham_${role}`;
      const patterns = [
        new RegExp(`'${from}'`, 'g'),
        new RegExp(`"${from}"`, 'g'),
        new RegExp(`\\b(TO|FROM|OWNER\\s+TO|ROLE)\\s+${from}\\b`, 'gi'),
      ];
      for (const re of patterns) {
        out = out.replace(re, (m, kw) => {
          changes.push({ line: i + 1, from, to });
          if (m.startsWith("'")) return `'${to}'`;
          if (m.startsWith('"')) return `"${to}"`;
          return `${kw} ${to}`;
        });
      }
    }
    return out;
  });
  return { text: lines.join('\n'), changes };
}

/** Expand files/directories to a sorted list of .sql paths (ARC-04: one
 * command sweeps a whole carrier tree, so no carrier is skipped by hand). */
export function collectSqlFiles(paths) {
  const out = [];
  for (const p of paths) {
    if (statSync(p).isDirectory()) {
      for (const name of readdirSync(p).sort()) out.push(...collectSqlFiles([join(p, name)]));
    } else if (p.endsWith('.sql')) out.push(p);
  }
  return out;
}

function main(argv) {
  const write = argv.includes('--write');
  const check = argv.includes('--check');
  const files = collectSqlFiles(argv.filter((a) => a !== '--write' && a !== '--check'));
  if (files.length === 0) {
    console.error('usage: codemod-alias-roles.mjs [--write|--check] <file.sql|dir>...');
    process.exit(2);
  }
  let total = 0;
  for (const f of files) {
    const sql = readFileSync(f, 'utf8');
    const { text, changes } = codemodAliasRoles(sql);
    for (const c of changes) console.log(`${f}:${c.line} ${c.from} -> ${c.to}`);
    total += changes.length;
    if (write && changes.length > 0) writeFileSync(f, text);
  }
  console.log(`alias-role codemod: ${total} change(s)${write ? ' written' : ' (dry-run, nothing written)'}`);
  // ARC-04 CI rule: a migration new to main may not name an alias role.
  if (check && total > 0) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
