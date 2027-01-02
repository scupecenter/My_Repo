#!/usr/bin/env node
// Settings route fate gate.
//
// Every operation a Nest controller serves under /settings (the @Controller
// prefix plus the method decorator, routes inherited from a base class
// included) has exactly one declared fate in
// tools/checks/settings-route-fates.json:
//
//   ui       a production web caller exists (an api.* call, a download/blob
//            helper, an <img src>, a settings-bundle entry, or a dispatch
//            table entry in apps/web/src, tests and mocks excluded). The
//            caller is computed from the code, never declared.
//   api-only no production web caller, with a documented reason whose
//            category is one of operational, other-surface, superseded,
//            embedded or contract.
//
// The gate fails when a served /settings operation is missing from the
// manifest (a new route with no decided fate), when a manifest row is stale
// (no controller serves it), when a ui row loses its caller, or when an
// api-only row gains one (reclassify it to ui in the same change). Measured
// on main 7391012dc86d / PR #4529 head 3fdd47d33513: 779 served settings
// operations on 559 paths; the contract carries 780 because GET /settings
// is documented contract-only in openapi-routes-baseline.txt.
//
// Run from the repository root:
//   node pmis/tools/checks/check-settings-route-fates.mjs [repo-root]
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const API_ONLY_CATEGORIES = ['operational', 'other-surface', 'superseded', 'embedded', 'contract'];

function walk(dir, exts, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) {
      if (name.name !== 'node_modules' && name.name !== 'generated' && name.name !== 'dist') walk(p, exts, out);
    } else if (exts.some((e) => name.name.endsWith(e))) out.push(p);
  }
  return out;
}

// Blank comments, keeping strings and line breaks (same approach as
// check-openapi-routes.mjs, so a decorator named in a comment is no route).
function stripComments(src) {
  let out = '';
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1] || '';
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') { out += ' '; i++; }
    } else if (c === '/' && n === '*') {
      out += '  '; i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { out += src[i] === '\n' ? '\n' : ' '; i++; }
      if (i < src.length) { out += '  '; i += 2; }
    } else if (c === "'" || c === '"' || c === '`') {
      const q = c;
      out += c; i++;
      while (i < src.length && src[i] !== q) {
        if (src[i] === '\\') { out += src.slice(i, i + 2); i += 2; continue; }
        if (q === '`' && src[i] === '$' && src[i + 1] === '{') {
          let depth = 0;
          while (i < src.length) {
            if (src[i] === '{') depth++;
            else if (src[i] === '}') { depth--; if (!depth) { out += src[i]; i++; break; } }
            out += src[i]; i++;
          }
          continue;
        }
        out += src[i]; i++;
      }
      if (i < src.length) { out += src[i]; i++; }
    } else { out += c; i++; }
  }
  return out;
}

const normalise = (p) => {
  let s = String(p).split('?')[0];
  s = s.replace(/\$\{[^}]*\}/g, '{}').replace(/\{[^}]+\}/g, '{}').replace(/:(\w+)(\([^)]*\))?\??/g, '{}');
  s = s.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (!s.startsWith('/')) s = `/${s}`;
  return s || '/';
};
const isSettingsPath = (p) => p === '/settings' || p.startsWith('/settings/');

/** entries: [{ path, content }] of apps/api/src TypeScript files.
 *  Returns Map "VERB /normalised/path" -> { display, where: [file:line] }. */
export function servedSettingsRoutes(entries) {
  const classes = new Map(); // name -> class record (base classes resolve by name)
  const records = [];
  for (const { path, content } of entries) {
    const src = stripComments(content);
    const classRe = /(?:^|\n)\s*(?:export\s+)?(?:default\s+)?(abstract\s+)?class\s+(\w+)([^{;]*)\{/g;
    let m;
    const fileClasses = [];
    while ((m = classRe.exec(src)) !== null) {
      const base = /\bextends\s+(\w+)/.exec(m[3])?.[1] || null;
      const rec = { name: m[2], base, file: path, start: m.index, prefixes: null, routes: [], methods: new Set() };
      fileClasses.push(rec);
      records.push(rec);
      if (!classes.has(rec.name)) classes.set(rec.name, rec);
    }
    for (const cm of src.matchAll(/@Controller\s*\(\s*([^)]*)\)/g)) {
      const owner = fileClasses.find((c) => c.start > cm.index);
      if (!owner) continue;
      const arg = cm[1].trim();
      const lits = [...arg.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]);
      owner.prefixes = lits.length ? lits : [''];
    }
    // Route decorators belong to the last class declared before them.
    for (const rm of src.matchAll(/@(Get|Post|Put|Patch|Delete)\s*\(\s*(?:'([^']*)'|"([^"]*)")?\s*\)/g)) {
      const owner = [...fileClasses].reverse().find((c) => c.start < rm.index);
      if (!owner) continue;
      const rest = src.slice(rm.index + rm[0].length);
      const method = /^\s*(?:@\w+(?:\([^)]*\))?\s*)*(?:(?:public|private|protected|static|async|override)\s+)*(\w+)\s*\(/.exec(rest)?.[1]
        || `?${src.slice(0, rm.index).split('\n').length}`;
      owner.methods.add(method);
      owner.routes.push({
        verb: rm[1].toUpperCase(),
        path: rm[2] ?? rm[3] ?? '',
        method,
        where: `${path}:${src.slice(0, rm.index).split('\n').length}`,
      });
    }
    for (const rec of fileClasses) {
      const seg = src.slice(rec.start);
      for (const mm of seg.matchAll(/(?:^|[};])\s*(?:(?:public|private|protected|static|async|override|readonly|abstract)\s+)*(\w+)\s*(?:<[^(){}]*>)?\s*\(/g)) {
        if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'super'].includes(mm[1])) rec.methods.add(mm[1]);
      }
    }
  }
  const classRoutes = (rec, seen = new Set()) => {
    if (seen.has(rec.name)) return [];
    seen.add(rec.name);
    let ops = [];
    if (rec.base && classes.has(rec.base)) {
      ops = classRoutes(classes.get(rec.base), seen).filter((op) => !rec.methods.has(op.method));
    }
    return [...ops, ...rec.routes];
  };
  const out = new Map();
  for (const rec of records) {
    if (!rec.prefixes) continue;
    for (const prefix of rec.prefixes) {
      for (const op of classRoutes(rec)) {
        const full = normalise(`${prefix}/${op.path}`);
        if (!isSettingsPath(full)) continue;
        const key = `${op.verb} ${full}`;
        if (!out.has(key)) out.set(key, { display: key, where: [] });
        out.get(key).where.push(`${op.where} ${rec.name}.${op.method}`);
      }
    }
  }
  return out;
}

function expandTemplate(tmpl, consts, txt, callIndex) {
  let s = tmpl.replace(/\$\{(\w+)\}/g, (whole, name) => consts[name] ?? whole);
  const m = /\$\{([^{}]*)\}/.exec(s);
  if (!m) return [s];
  const inner = m[1];
  if (inner.trim() === 'action') {
    const unions = [...txt.matchAll(/action:\s*((?:'[^']+'\s*\|?\s*)+)/g)].filter((u) => u.index < callIndex);
    const acts = unions.length ? [...unions[unions.length - 1][1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : [];
    if (acts.length) return acts.flatMap((a) => expandTemplate(s.slice(0, m.index) + a + s.slice(m.index + m[0].length), consts, txt, callIndex));
  }
  const lits = [...inner.matchAll(/'([^']*)'|"([^"]*)"/g)].map((x) => x[1] ?? x[2]);
  if (lits.length && (inner.includes('?') || inner.includes(':'))) {
    const alts = inner.includes('??') ? [...lits, '{}'] : lits;
    return alts.flatMap((lit) => expandTemplate(s.slice(0, m.index) + lit + s.slice(m.index + m[0].length), consts, txt, callIndex));
  }
  return expandTemplate(`${s.slice(0, m.index)}{}${s.slice(m.index + m[0].length)}`, consts, txt, callIndex);
}

/** entries: [{ path, content }] of apps/web/src production files (no tests,
 *  no mocks, no generated schema). Returns Map "VERB /path" -> [file:line]. */
export function webSettingsCallers(entries) {
  const out = new Map();
  const add = (verb, raw, where) => {
    const p = normalise(raw);
    if (!isSettingsPath(p)) return;
    const key = `${verb} ${p}`;
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(where);
  };
  for (const { path, content: txt } of entries) {
    const consts = {};
    for (const m of txt.matchAll(/(?:const|let)\s+(\w+)\s*(?::[^=\n]+)?=\s*['"`](\/[^'"`]*)['"`]/g)) consts[m[1]] = m[2];
    const lineOf = (idx) => `${path}:${txt.slice(0, idx).split('\n').length}`;
    for (const m of txt.matchAll(/api\.(get|post|put|patch|del)\b/g)) {
      const verb = m[1] === 'del' ? 'DELETE' : m[1].toUpperCase();
      let i = m.index + m[0].length;
      while (i < txt.length && /\s/.test(txt[i])) i++;
      if (txt[i] === '<') {
        let depth = 0;
        while (i < txt.length) {
          if (txt[i] === '<') depth++;
          else if (txt[i] === '>') { depth--; if (!depth) { i++; break; } }
          i++;
        }
      }
      while (i < txt.length && /\s/.test(txt[i])) i++;
      if (txt[i] !== '(') continue;
      let j = i + 1;
      let depth = 0;
      let inq = null;
      while (j < txt.length) {
        const c = txt[j];
        if (inq) {
          if (c === '\\') { j += 2; continue; }
          if (c === inq) inq = null;
          j++; continue;
        }
        if (c === "'" || c === '"' || c === '`') inq = c;
        else if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { if (!depth) break; depth--; }
        else if (c === ',' && !depth) break;
        j++;
      }
      const arg = txt.slice(i + 1, j).trim();
      let resolved = [];
      const lit = /^['"`]([^'"`]*)['"`]$/s.exec(arg);
      if (lit) resolved = expandTemplate(lit[1], consts, txt, m.index);
      else if (consts[arg]) resolved = [consts[arg]];
      else {
        const plus = /^(\w+)\s*\+\s*['"`]([^'"`]*)['"`]$/.exec(arg);
        if (plus && consts[plus[1]]) resolved = expandTemplate(consts[plus[1]] + plus[2], consts, txt, m.index);
        else if (/^\w+\[[^\]]+\]$/.test(arg)) {
          resolved = [...txt.matchAll(/:\s*['"`](\/settings\/[^'"`]*)['"`]/g)].map((x) => x[1]);
        } else {
          const cand = [...arg.matchAll(/`([^`]*)`|'(\/[^']*)'/g)].map((x) => x[1] ?? x[2])
            .filter((t) => t.startsWith('/') || t.startsWith('${'));
          if (cand.length && (arg.includes('?') || arg.includes('{'))) {
            resolved = cand.flatMap((t) => expandTemplate(t, consts, txt, m.index));
          }
        }
      }
      // A dispatch table object literal inside the template, e.g.
      // `/settings/.../${{ enable: 'activation', ... }[action]}`.
      if (!resolved.length || resolved.some((r) => r.includes('${'))) {
        const tmpl = /`([^`]*)`/.exec(arg)?.[1];
        if (tmpl && tmpl.includes('${{')) {
          const lits = [...tmpl.matchAll(/:\s*'([^']+)'/g)].map((x) => x[1]);
          const head = tmpl.slice(0, tmpl.indexOf('${{'));
          resolved = lits.map((lit) => head + lit);
        }
      }
      for (const r of resolved) add(verb, r, lineOf(m.index));
    }
    // Download/blob helpers are GET doors; postBlobDownload is POST.
    for (const [helper, verb] of [['downloadFile', 'GET'], ['fetchText', 'GET'], ['fetchBlob', 'GET'], ['viewFile', 'GET'], ['postBlobDownload', 'POST']]) {
      for (const m of txt.matchAll(new RegExp(`${helper}\\(\\s*['"\`]([^'"\`]*)['"\`]`, 'g'))) {
        for (const r of expandTemplate(m[1], consts, txt, m.index)) add(verb, r, lineOf(m.index));
      }
    }
    for (const m of txt.matchAll(/src=\{`([^`]*)`\}/g)) {
      const hit = /(\/settings\/[^`?]*)(?:\?[^`]*)?$/.exec(m[1]);
      if (hit) add('GET', hit[1], lineOf(m.index));
    }
    // Settings bundle entries are fetched and written by SettingsBundle.tsx
    // through entry.get / entry.put (lib/settingsBundle.ts).
    if (path.endsWith('lib/settingsBundle.ts')) {
      for (const m of txt.matchAll(/get:\s*'([^']+)',\s*put:\s*'([^']+)'/g)) {
        add('GET', m[1], lineOf(m.index));
        add('PUT', m[2], lineOf(m.index));
      }
    }
    // POST dispatch tables: { path: '/settings/...', body } handed to a
    // mutation whose mutationFn is api.post(a.path / v.path).
    if (path.endsWith('components/SelfHealingPanel.tsx') || path.endsWith('api/rolloutPlan.ts')) {
      for (const m of txt.matchAll(/path:\s*['"`](\/settings\/[^'"`]*)['"`]/g)) add('POST', m[1], lineOf(m.index));
    }
  }
  return out;
}

/** Pure comparison; manifest is the parsed settings-route-fates.json. */
export function findFateViolations(served, callers, manifest) {
  const violations = [];
  const routes = manifest?.routes ?? {};
  for (const [key, op] of [...served].sort()) {
    const row = routes[key];
    if (!row) {
      violations.push(`${key} (${[...new Set(op.where)].join(', ')}): served settings route with no declared fate — wire it in Settings and mark it "ui", or document it "api-only" with a reason in settings-route-fates.json`);
      continue;
    }
    const called = callers.has(key);
    if (row.fate === 'ui' && !called) {
      violations.push(`${key}: declared "ui" but no production web caller exists — wire it or reclassify it "api-only" with a reason`);
    } else if (row.fate === 'api-only') {
      const reason = typeof row.reason === 'string' ? row.reason : '';
      const category = reason.split(':')[0]?.trim();
      if (!API_ONLY_CATEGORIES.includes(category) || reason.length < category.length + 12) {
        violations.push(`${key}: "api-only" needs a reason "<category>: <why>" with category one of ${API_ONLY_CATEGORIES.join(', ')}`);
      }
      if (called) {
        violations.push(`${key}: declared "api-only" but a production web caller exists (${callers.get(key)[0]}) — reclassify it "ui"`);
      }
    } else if (row.fate !== 'ui') {
      violations.push(`${key}: unknown fate ${JSON.stringify(row.fate)} — use "ui" or "api-only"`);
    }
  }
  for (const key of Object.keys(routes).sort()) {
    if (!served.has(key)) violations.push(`${key}: stale manifest row, no controller serves it — delete the row`);
  }
  return violations;
}

function listEntries(root, sub, exts, exclude) {
  const base = join(root, sub);
  return walk(base, exts)
    .filter((p) => !exclude(p))
    .map((p) => ({ path: relative(root, p).split('\\').join('/'), content: readFileSync(p, 'utf8') }));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const apiEntries = listEntries(root, 'pmis/apps/api/src', ['.ts'],
    (p) => p.endsWith('.test.ts') || p.endsWith('.spec.ts'));
  const webEntries = listEntries(root, 'pmis/apps/web/src', ['.ts', '.tsx'],
    (p) => p.includes('.test.') || p.endsWith('api/schema.d.ts') || p.includes('/mocks/'));
  const manifest = JSON.parse(readFileSync(join(root, 'pmis/tools/checks/settings-route-fates.json'), 'utf8'));
  const served = servedSettingsRoutes(apiEntries);
  const callers = webSettingsCallers(webEntries);
  const violations = findFateViolations(served, callers, manifest);
  if (violations.length > 0) {
    console.error(`Settings route fates FAILED (${violations.length}):`);
    for (const v of violations) console.error(`- ${v}`);
    process.exit(1);
  }
  const rows = Object.values(manifest.routes);
  const ui = rows.filter((r) => r.fate === 'ui').length;
  console.log(`Settings route fates passed: ${served.size} served settings operations, ${ui} with a production web caller, ${rows.length - ui} documented api-only, 0 unclassified.`);
}
