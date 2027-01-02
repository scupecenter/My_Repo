#!/usr/bin/env node
// ARCH46-28..36 static gates (2026-12-21). One blocking gate for the debt classes that used to
// pass silently; every class is proven by a negative fixture in check-arch-security-gates.test.mjs:
//   gitleaks-path-allowlist  .gitleaks.toml must not allowlist whole paths (fingerprints only, item 29)
//   password-fallback        no `process.env.*PASSWORD ?? 'literal'` / `${VAR:-literal}` admin fallback (item 30)
//   silent-catch             no NEW catch that swallows a failure without log/throw/record (item 35)
//   weak-test                no NEW tautology, unreferenced skip, or source-text assertion (item 36)
// Known silent-catch / weak-test debt lives in arch-security-baseline.txt as `class:file:count`;
// a count may only shrink: a higher count fails, a lower count fails until the baseline row is
// lowered in the same change (stale rows are not allowed to hide new debt elsewhere).
// Run: node pmis/tools/checks/check-arch-security-gates.mjs   (ARCH_GATES_ROOT points the self-test at a fixture)
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.ARCH_GATES_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (p) => readFileSync(join(root, p), 'utf8');
const findings = [];

function walk(dir, exts, out = []) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return out;
  for (const e of readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git' || e.name === 'generated') continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, exts, out);
    else if (exts.some((x) => e.name.endsWith(x))) out.push(rel);
  }
  return out;
}

// Item 29: gitleaks path allowlists hide every future secret under the path. Fingerprints in
// .gitleaksignore name one reviewed finding each and stay allowed.
if (existsSync(join(root, '.gitleaks.toml'))) {
  const toml = read('.gitleaks.toml');
  const allow = /\[allowlist\]([\s\S]*?)(?:\n\[|$)/.exec(toml)?.[1] ?? '';
  if (/^\s*paths\s*=/m.test(allow)) findings.push('gitleaks-path-allowlist:.gitleaks.toml:1');
}

// Item 30: a default/fallback password literal next to a password environment variable.
const PW_FALLBACK = [
  /process\.env\.[A-Z0-9_]*PASSWORD[A-Z0-9_]*\s*(?:\?\?|\|\|)\s*['"`][^'"`]+['"`]/,
  /\$\{[A-Z0-9_]*PASSWORD[A-Z0-9_]*:[-=](?!\$)[^}\s][^}]*\}/,
  /(?:ADMIN_PASSWORD|WALK_ADMIN_PASSWORD)\s*=\s*['"][^'"]+['"]/,
];
for (const f of [...walk('pmis/tools', ['.sh', '.cjs', '.mjs', '.ts']), ...walk('pmis/infra', ['.sh', '.yml', '.yaml'])]) {
  if (/test|fixture/i.test(f)) continue; // throwaway CI values are named as such in the test scripts
  const text = read(f);
  const n = PW_FALLBACK.reduce((acc, re) => acc + (text.match(new RegExp(re, 'g'))?.length ?? 0), 0);
  if (n) findings.push(`password-fallback:${f}:${n}`);
}

// Items 35/36: counted debt classes, baseline-capped per file.
const SILENT_CATCH = [
  /\.catch\(\s*\(\)\s*=>\s*(?:undefined|null|false|0|\[\]|\{\})\s*\)/g,
  /catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\*[^*]*\*\/\s*)?\}/g,
  /catch\s*(?:\([^)]*\))?\s*\{\s*return\s+(?:undefined|null|false|0|\[\]|\{\})\s*;?\s*\}/g,
];
const WEAK_TEST = [
  /expect\(\s*(?:true|1|'x'|"x")\s*\)\s*\.\s*(?:toBe|toEqual)\(\s*(?:true|1|'x'|"x")\s*\)/g,
  /\b(?:it|test|describe)\.skip\s*\(/g,
  /\b(?:xit|xtest|xdescribe)\s*\(/g,
];
const SOURCE_TEXT = /readFileSync\([^)]*(?:src\/|\.ts['"`])[^)]*\)[\s\S]{0,400}?\.toContain\(/g;
const counts = new Map();
const bump = (cls, file, n) => { if (n) counts.set(`${cls}:${file}`, (counts.get(`${cls}:${file}`) ?? 0) + n); };
for (const f of walk('pmis/apps/api/src', ['.ts'])) {
  if (f.endsWith('.test.ts')) continue;
  const text = read(f);
  for (const re of SILENT_CATCH) bump('silent-catch', f, text.match(re)?.length ?? 0);
}
for (const f of [...walk('pmis/apps/api/test', ['.ts']), ...walk('pmis/apps/web/src', ['.test.ts', '.test.tsx'])]) {
  const text = read(f);
  for (const re of WEAK_TEST) bump('weak-test', f, text.match(re)?.length ?? 0);
  bump('source-text-test', f, text.match(SOURCE_TEXT)?.length ?? 0);
}

const baseline = new Map();
const baselinePath = 'pmis/tools/checks/arch-security-baseline.txt';
if (existsSync(join(root, baselinePath))) {
  for (const line of read(baselinePath).split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const m = /^([a-z-]+):(.+):(\d+)$/.exec(t);
    if (m) baseline.set(`${m[1]}:${m[2]}`, Number(m[3]));
  }
}
for (const [key, n] of [...counts.entries()].sort()) {
  const allowed = baseline.get(key) ?? 0;
  if (n > allowed) findings.push(`${key}:${n} exceeds baseline ${allowed}`);
  else if (n < allowed) findings.push(`${key}:${n} below baseline ${allowed} (lower the baseline row in this change)`);
}
for (const key of baseline.keys()) {
  if (!counts.has(key)) findings.push(`${key}:0 below baseline ${baseline.get(key)} (remove the baseline row in this change)`);
}

if (findings.length) {
  console.error(`arch security gates: ${findings.length} finding(s):`);
  for (const f of findings) console.error(`  - ${f}`);
  console.error('Fix the debt or, for a reviewed exception, name it in the code with a reason the gate can see; never raise a baseline count.');
  process.exit(1);
}
const total = [...counts.values()].reduce((a, b) => a + b, 0);
console.log(`arch security gates: gitleaks fingerprints only, no password fallback, ${total} baselined silent-catch/weak-test occurrence(s) and none new.`);
