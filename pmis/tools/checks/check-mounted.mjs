#!/usr/bin/env node
// MRG-03 mounted-everything guard (static, fast; no AppModule boot, no DB).
//
// When shared registration files conflict, controllers, providers, routes and
// menu entries are dropped silently: the code compiles and the feature is
// missing. This guard proves, from source alone, that everything is mounted:
//
//   1. api:       every @Controller/@Injectable class under apps/api/src is
//                 named in the AppModule controllers/providers closure
//                 (app.module.ts arrays plus every imported *CONTROLLERS /
//                 *PROVIDERS array constant, resolved recursively).
//   2. page:      every .tsx module under apps/web/src/pages is reachable in
//                 the non-test import graph from apps/web/src/main.tsx
//                 (static imports, lazy(() => import(...)) and re-exports).
//      settings:  every SETTINGS_TABS tab/section key has a matching nested
//                 <Route> in pages/settings/Settings.tsx, and every nested
//                 settings route path is declared in SETTINGS_TABS
//                 (frame routes all/group/:g/index are excepted below).
//   3. component: every exported PascalCase component in apps/web/src has a
//                 non-test importer (named import, namespace member use, or
//                 re-export consumed elsewhere). This is the component-only,
//                 test-excluding companion of check-dead-web-exports.mjs,
//                 which counts any identifier reference including tests.
//
// Current violations on main are frozen in mounted-baseline.txt (ratchet):
// the guard fails on any NEW violation and reports baseline rows that have
// been cleaned so they are deleted in the same change. The baseline only
// ever shrinks; never add a row to make a new drop pass -- mount the thing
// or add a reviewed exception below with its reason.
//
// Run from the repository root:
//   node pmis/tools/checks/check-mounted.mjs [--record]
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const baselinePath = join(repoRoot, 'pmis', 'tools', 'checks', 'mounted-baseline.txt');

// Reviewed exceptions: mounted by a mechanism the static graph cannot see.
// Keep this list short; each entry names the mechanism.
export const EXCEPTIONS = new Set([
  // Settings frame routes, not tabs: the index, the all-settings index and
  // the group page are reached from the settings home, not SETTINGS_TABS.
  'settings-route:all',
  'settings-route:group/:g',
  // Legacy redirects kept for old bookmarks; deliberately not tabs
  // (Settings.tsx: workflow/columns -> registers/columns,
  // documents/library -> documents/types).
  'settings-route:workflow/columns',
  'settings-route:documents/library',
]);

const isTest = (p) => /\.(test|spec)\.(ts|tsx)$/.test(p) || p.includes('/__tests__/');

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p, out); }
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const read = (p) => readFileSync(p, 'utf8');
const rel = (p) => relative(repoRoot, p).split(sep).join('/');

/** Import specifiers of a module: static, dynamic and re-export. */
export function specifiers(text) {
  const out = [];
  for (const m of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of text.matchAll(/^\s*import\s+['"]([^'"]+)['"]/gm)) out.push(m[1]);
  return out;
}

/** Resolve a specifier to a file inside web/src, or null (package/asset). */
export function resolveWeb(fromFile, spec, webSrc) {
  let base = null;
  if (spec.startsWith('@/')) base = join(webSrc, spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(fromFile), spec);
  else return null;
  for (const cand of [base + '.tsx', base + '.ts', join(base, 'index.tsx'), join(base, 'index.ts'), base]) {
    if (/\.(ts|tsx)$/.test(cand) && existsSync(cand)) return cand;
  }
  return null;
}

/** Classes decorated with @Controller/@Injectable in one API source file. */
export function decoratedClasses(text) {
  const out = [];
  // Decorator stack (args may nest one level) directly above the class.
  const re = /@(?:Controller|Injectable)\s*\((?:[^()]|\([^()]*\))*\)\s*(?:@\w+\s*(?:\((?:[^()]|\([^()]*\))*\))?\s*)*(?:export\s+)?(abstract\s+)?class\s+(\w+)/g;
  for (const m of text.matchAll(re)) if (!m[1]) out.push(m[2]); // abstract bases mount through subclasses
  return out;
}

/** Identifiers inside the first balanced [...] after `marker` in text. */
function arrayIdents(text, marker) {
  const at = text.indexOf(marker);
  if (at === -1) return [];
  const open = text.indexOf('[', at);
  if (open === -1) return [];
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']' && --depth === 0) {
      return [...text.slice(open, i).matchAll(/[A-Za-z_$][\w$]*/g)].map((m) => m[0]);
    }
  }
  return [];
}

/** name -> source file for every relative import in a module. */
function importMap(file, text) {
  const map = new Map();
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"]/g)) {
    let target = resolve(dirname(file), m[2]);
    for (const cand of [target + '.ts', join(target, 'index.ts'), target]) {
      if (existsSync(cand)) { target = cand; break; }
    }
    for (const part of m[1].split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim();
      if (name) map.set(name, target);
    }
  }
  return map;
}

/** AppModule registration closure: class names mounted as controller/provider. */
export function registeredClasses(apiSrc) {
  const appModule = join(apiSrc, 'app.module.ts');
  const text = read(appModule);
  const mounted = new Set();
  const seenArrays = new Set();
  const queue = [];
  for (const marker of ['controllers:', 'providers:']) {
    for (const id of arrayIdents(text, marker)) queue.push([id, appModule, text]);
  }
  while (queue.length) {
    const [id, file, fileText] = queue.pop();
    mounted.add(id);
    // An imported array constant (X_CONTROLLERS / X_PROVIDERS / local const):
    // expand its elements from the defining module, recursively.
    const imports = importMap(file, fileText);
    const defFile = imports.get(id) ?? file;
    const key = `${defFile}:${id}`;
    if (seenArrays.has(key) || !existsSync(defFile)) continue;
    seenArrays.add(key);
    const defText = defFile === file ? fileText : read(defFile);
    const decl = new RegExp(`(?:export\\s+)?const\\s+${id}\\b[^=]*=\\s*\\[`);
    const m = defText.match(decl);
    if (!m) {
      // A re-export barrel (modules.generated.ts imports each area bundle
      // and re-exports it): the array is defined one hop further, in the
      // module the barrel itself imports the name from. Follow that hop
      // instead of reporting every bundled class as unmounted.
      if (defFile !== file && importMap(defFile, defText).has(id)) {
        queue.push([id, defFile, defText]);
      }
      continue;
    }
    for (const el of arrayIdents(defText.slice(m.index), '=')) {
      if (el !== id) queue.push([el, defFile, defText]);
    }
  }
  return mounted;
}

/** Nested settings route paths ("tab", "tab/section") from Settings.tsx JSX. */
export function settingsRoutes(text) {
  const routes = [];
  const stack = [];
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf('<Route', i);
    const close = text.indexOf('</Route>', i);
    if (close !== -1 && (open === -1 || close < open)) { stack.pop(); i = close + 8; continue; }
    if (open === -1) break;
    // Scan to the closing '>' of this tag, skipping quoted strings and
    // {...} expressions (element={<X />} contains its own '>').
    let j = open + 6, depth = 0, quote = null;
    for (; j < text.length; j++) {
      const c = text[j];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'" || c === '`') quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    const tag = text.slice(open, j);
    const path = tag.match(/\bpath="([^"]+)"/)?.[1];
    const full = [...stack, path].filter(Boolean).join('/');
    if (path && full) routes.push(full);
    if (!tag.trimEnd().endsWith('/')) stack.push(path ?? null);
    i = j + 1;
  }
  return routes;
}

/** Tab and tab/section keys declared in settingsTabs.ts. */
export function settingsTabKeys(text) {
  const keys = [];
  for (const m of text.matchAll(/\{\s*key:\s*'([^']+)',\s*(?:advanced:\s*true,\s*)?sections:\s*\[([^\]]*)\]/g)) {
    keys.push(m[1]);
    for (const s of m[2].matchAll(/key:\s*'([^']+)'/g)) keys.push(`${m[1]}/${s[1]}`);
  }
  return keys;
}

export function collectViolations(root = repoRoot) {
  const apiSrc = join(root, 'pmis', 'apps', 'api', 'src');
  const webSrc = join(root, 'pmis', 'apps', 'web', 'src');
  const violations = [];
  const counts = {};

  // 1. API controllers/providers mounted in AppModule.
  const mounted = registeredClasses(apiSrc);
  let apiTotal = 0;
  for (const f of walk(apiSrc)) {
    if (isTest(f) || f.includes(`${sep}generated${sep}`)) continue;
    for (const cls of decoratedClasses(read(f))) {
      apiTotal++;
      if (!mounted.has(cls)) violations.push(`api:${rel(f)}:${cls}`);
    }
  }
  counts.api = apiTotal;

  // Web import graph (non-test) from the entry point.
  const webFiles = walk(webSrc).filter((f) => !isTest(f));
  const edges = new Map();
  const importersOf = new Map(); // file -> Set of importing files
  const namedImports = new Map(); // file -> Set of names imported from it
  for (const f of webFiles) {
    const text = read(f);
    const targets = new Set();
    for (const spec of specifiers(text)) {
      const t = resolveWeb(f, spec, webSrc);
      if (t) targets.add(t);
    }
    edges.set(f, targets);
    for (const t of targets) {
      if (!importersOf.has(t)) importersOf.set(t, new Set());
      importersOf.get(t).add(f);
    }
    for (const m of text.matchAll(/import\s+(?:type\s+)?(?:(\w+)\s*,\s*)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      const t = resolveWeb(f, m[3], webSrc);
      if (!t) continue;
      if (!namedImports.has(t)) namedImports.set(t, new Set());
      for (const part of m[2].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim();
        if (name) namedImports.get(t).add(name);
      }
    }
    for (const m of text.matchAll(/export\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"]([^'"]+)['"]/g)) {
      const t = resolveWeb(f, m[2], webSrc);
      if (!t) continue;
      if (!namedImports.has(t)) namedImports.set(t, new Set());
      for (const part of m[1].split(',')) {
        const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim();
        if (name) namedImports.get(t).add(name);
      }
    }
    // lazy(() => import('x').then((m) => ({ default: m.Name }))) and
    // namespace member use count as importing Name from x.
    for (const m of text.matchAll(/import\s*\(\s*['"]([^'"]+)['"]\s*\)\s*\.then\(\s*\(?\s*(\w+)\s*\)?\s*=>[^)]*?\b\2\.(\w+)/g)) {
      const t = resolveWeb(f, m[1], webSrc);
      if (!t) continue;
      if (!namedImports.has(t)) namedImports.set(t, new Set());
      namedImports.get(t).add(m[3]);
    }
  }
  const reachable = new Set();
  const stack = [join(webSrc, 'main.tsx')];
  while (stack.length) {
    const f = stack.pop();
    if (reachable.has(f)) continue;
    reachable.add(f);
    for (const t of edges.get(f) ?? []) stack.push(t);
  }

  // 2. Pages reachable from a route; settings tabs/routes agree.
  const pagesDir = join(webSrc, 'pages');
  let pageTotal = 0;
  for (const f of walk(pagesDir)) {
    if (isTest(f) || !f.endsWith('.tsx')) continue;
    pageTotal++;
    if (!reachable.has(f)) violations.push(`page:${rel(f)}`);
  }
  counts.page = pageTotal;

  const tabKeys = settingsTabKeys(read(join(pagesDir, 'settings', 'settingsTabs.ts')));
  const routes = settingsRoutes(read(join(pagesDir, 'settings', 'Settings.tsx')));
  counts.settingsTabs = tabKeys.length;
  counts.settingsRoutes = routes.length;
  for (const k of tabKeys) if (!routes.includes(k)) violations.push(`settings-tab:${k}`);
  for (const r of routes) if (!tabKeys.includes(r)) violations.push(`settings-route:${r}`);

  // 3. Exported components with a non-test importer.
  let compTotal = 0;
  for (const f of webFiles) {
    if (!f.endsWith('.tsx')) continue;
    const text = read(f);
    const names = new Set();
    for (const m of text.matchAll(/export\s+(?:const|function|class)\s+([A-Z][A-Za-z0-9]*[a-z][\w$]*)/g)) names.add(m[1]);
    for (const m of text.matchAll(/export\s*\{([^}]*)\}(?!\s*from)/g)) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim();
        if (name && /^[A-Z][A-Za-z0-9]*[a-z]/.test(name)) names.add(name);
      }
    }
    const imported = namedImports.get(f) ?? new Set();
    const hasImporter = [...(importersOf.get(f) ?? [])].some((g) => g !== f);
    for (const n of names) {
      compTotal++;
      // Imported by name, or the module is imported at all and the name is
      // re-exported through a barrel that is itself consumed (namedImports
      // already records the barrel's re-export above).
      if (!imported.has(n) && !(hasImporter && imported.has('default'))) {
        violations.push(`component:${rel(f)}:${n}`);
      }
    }
  }
  counts.component = compTotal;

  return { violations: [...new Set(violations)].filter((v) => !EXCEPTIONS.has(v)).sort(), counts };
}

function main() {
  const { violations, counts } = collectViolations();
  console.log(`mounted check: ${counts.api} api classes, ${counts.page} page modules, ` +
    `${counts.settingsTabs} settings tab keys / ${counts.settingsRoutes} settings routes, ` +
    `${counts.component} exported components; ${violations.length} violations`);
  if (process.argv.includes('--record')) {
    writeFileSync(baselinePath, violations.join('\n') + (violations.length ? '\n' : ''));
    console.log(`baseline recorded: ${violations.length} rows`);
    return;
  }
  const baseline = new Set(existsSync(baselinePath)
    ? read(baselinePath).split('\n').filter(Boolean) : []);
  const fresh = violations.filter((v) => !baseline.has(v));
  const cleaned = [...baseline].filter((b) => !violations.includes(b));
  if (cleaned.length) {
    console.log('mounted: cleaned since the baseline (delete these rows):');
    cleaned.forEach((c) => console.log(`  ${c}`));
  }
  if (fresh.length) {
    console.log('NEW unmounted (mount it, or add a reviewed exception with its mechanism):');
    fresh.forEach((v) => console.log(`  ${v}`));
    process.exit(1);
  }
  console.log(`mounted: ok (${violations.length} on the baseline, no new ones)`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
