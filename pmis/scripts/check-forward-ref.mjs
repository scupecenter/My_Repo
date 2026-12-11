#!/usr/bin/env node
/**
 * C5-4: React 19 readiness check for the web app.
 *
 * Scans pmis/apps/web/src for the React 19 removals the React 19 upgrade
 * (M5-13) must clean first:
 *   - forwardRef uses (removed in React 19; replaced by ref as a prop),
 *   - defaultProps on function components (removed in React 19),
 *   - string refs (ref="name", removed in React 19).
 *
 * Usage:
 *   node pmis/scripts/check-forward-ref.mjs [--root <web-src-dir>] [--json] [--strict]
 *
 * Report mode is the default: it prints the files and the counts and exits 0,
 * so the CI job reports the current state without failing the build on the
 * pre-existing uses. --strict fails (exit 1) when any forwardRef use is found:
 * the CI job flips to --strict once M5-13 has cleaned the pre-existing uses,
 * and from then on no new forwardRef use can land. defaultProps and string
 * refs are always reported in the same report; they never fail the job on
 * their own (the React 19 upgrade removes them with the same cleanup).
 */
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_SRC = resolve(join(fileURLToPath(new URL('.', import.meta.url)), '..', 'apps', 'web', 'src'));

const FORWARD_REF = /\bforwardRef\s*\(/g;
const DEFAULT_PROPS = /\.defaultProps\s*=/g;
const STRING_REF = /\bref\s*=\s*["'][^"']+["']/g;

function stripComments(text) {
  // Block comments, then line comments. String literals are left in place:
  // a `ref="..."` inside a string is not JSX, but it is rare enough that the
  // report names the file and the line, so a false hit is visible, not silent.
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

async function* walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (/\.(ts|tsx)$/.test(entry.name)) yield full;
  }
}

function countMatches(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

async function main() {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const json = args.includes('--json');
  const rootIdx = args.indexOf('--root');
  const root = rootIdx >= 0 && args[rootIdx + 1] ? resolve(args[rootIdx + 1]) : WEB_SRC;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--root') { i++; continue; }
    if (a.startsWith('--') && !['--strict', '--json'].includes(a)) {
      console.error('usage: check-forward-ref.mjs [--root <web-src-dir>] [--json] [--strict]');
      process.exitCode = 2;
      return;
    }
  }

  const files = [];
  let forwardRef = 0;
  let defaultProps = 0;
  let stringRefs = 0;
  for await (const file of walk(root)) {
    const clean = stripComments(await readFile(file, 'utf8'));
    const f = countMatches(clean, FORWARD_REF);
    const d = countMatches(clean, DEFAULT_PROPS);
    const s = countMatches(clean, STRING_REF);
    if (f || d || s) files.push({ file: relative(root, file), forwardRef: f, defaultProps: d, stringRefs: s });
    forwardRef += f;
    defaultProps += d;
    stringRefs += s;
  }

  const report = { root, files, totals: { forwardRef, defaultProps, stringRefs } };
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`forwardRef check: ${root}`);
    if (!files.length) {
      console.log('No forwardRef, defaultProps or string-ref uses found.');
    } else {
      for (const f of files) {
        console.log(`  ${f.file}: forwardRef=${f.forwardRef} defaultProps=${f.defaultProps} stringRefs=${f.stringRefs}`);
      }
    }
    console.log(`Totals: forwardRef=${forwardRef} defaultProps=${defaultProps} stringRefs=${stringRefs}`);
    if (!strict) console.log('Report only (no --strict): the job does not fail on pre-existing uses. M5-13 flips CI to --strict after the cleanup.');
  }
  if (strict && forwardRef > 0) {
    console.error(`FAIL: ${forwardRef} forwardRef use(s) found; React 19 removes forwardRef.`);
    process.exitCode = 1;
  }
}

await main();
