#!/usr/bin/env node
// Code <-> contract route gate. The OpenAPI contract is hand-written and no
// generator derives it from the controllers, so served routes drifted out of
// it (175 operations were missing when this gate was added, then 14 more the
// first completion pass missed) and phantom contract paths drifted in. This
// gate compares, statically:
//   1. every route a Nest controller serves (apps/api/src/**/*.ts: the
//      @Controller prefix, array prefixes, method decorators, and routes
//      inherited from a base class resolved through its import) must be an
//      operation in contracts/openapi.yaml — no baseline, no exceptions;
//   2. every contract operation must be served by a controller, except the
//      documented contract-only operations in
//      tools/checks/openapi-routes-baseline.txt (shrink-only: a stale
//      baseline line fails, so fixing a route deletes its line in the same
//      change);
//   3. no method+path is declared by two controllers (MRG-04): Nest serves
//      the first registered handler, so a parallel implementation silently
//      shadows the other. Existing duplicates, if any, are recorded with
//      their declaration count in tools/checks/duplicate-routes-baseline.txt
//      as a shrink-only ratchet — a new duplicate, a count above the
//      baseline, or a stale baseline line all fail. An @All handler counts
//      against every verb on its path.
// Path parameters are normalised ({id} == :id == {}) because the two sides
// name them independently; everything else must match exactly. A route
// decorator this scanner cannot parse (a variable, a template literal with
// interpolation, an object without a literal path) fails loudly instead of
// being skipped, so a new decorator shape cannot silently reopen the drift.
// Run: node tools/checks/check-openapi-routes.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.OPENAPI_ROUTES_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const apiSrc = join(root, 'apps/api/src');
const failures = [];

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) {
      if (name.name !== 'node_modules' && name.name !== 'generated') walk(p, out);
    } else if (name.name.endsWith('.ts') && !name.name.endsWith('.test.ts') && !name.name.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}
const rel = (p) => relative(root, p).split('\\').join('/');

// Blank out comments, keeping strings and line breaks, so a decorator named
// in a comment (the phantom /settings/<area> came from one) is never read as
// a route and line numbers stay true.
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

// Same-length copy with string, template and regex-literal interiors blanked,
// so bracket matching never counts a brace that lives inside a literal.
// Decorator arguments are read from the unmasked text at the same offsets.
function maskLiterals(src) {
  const out = src.split('');
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  let i = 0;
  let prev = '';
  while (i < src.length) {
    const c = src[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') { if (src[j] === '\\') j++; j++; }
      blank(i + 1, j); i = j + 1; prev = c; continue;
    }
    if (c === '`') {
      let j = i + 1;
      const stack = [];
      while (j < src.length) {
        if (src[j] === '\\') { j += 2; continue; }
        if (stack.length === 0 && src[j] === '`') break;
        if (src[j] === '$' && src[j + 1] === '{') { stack.push('}'); j += 2; continue; }
        if (stack.length && src[j] === '`') {
          j++;
          while (j < src.length && src[j] !== '`') { if (src[j] === '\\') j++; j++; }
          j++; continue;
        }
        if (stack.length && src[j] === '{') stack.push('}');
        else if (stack.length && src[j] === '}') stack.pop();
        j++;
      }
      blank(i + 1, j); i = j + 1; prev = '`'; continue;
    }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>^~'.includes(prev))) {
      let j = i + 1;
      let inClass = false;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') inClass = true;
        else if (src[j] === ']') inClass = false;
        else if (src[j] === '/' && !inClass) break;
        j++;
      }
      if (src[j] === '/') { blank(i + 1, j); i = j + 1; prev = '/'; continue; }
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out.join('');
}

// Index just past the bracket matching src[open] in masked text; -1 if unbalanced.
function matchBracket(src, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const close = pairs[src[open]];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === src[open]) depth++;
    else if (src[i] === close) { depth--; if (!depth) return i + 1; }
  }
  return -1;
}

const lineOf = (src, idx) => src.slice(0, idx).split('\n').length;

// The literal paths in one decorator argument: '' for (), one string, an
// array of strings, or an object with a literal `path`. Anything else is a
// loud failure: guessing a route would reopen the drift this gate closes.
function decoratorPaths(arg, where) {
  const a = arg.trim();
  if (!a) return [''];
  const str = (s) => {
    const m = /^'([^'\\]*)'$|^"([^"\\]*)"$|^`([^`\\$]*)`$/.exec(s.trim());
    return m ? (m[1] ?? m[2] ?? m[3]) : null;
  };
  const one = str(a);
  if (one !== null) return [one];
  if (a.startsWith('[') && a.endsWith(']')) {
    const parts = a.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
    const vals = parts.map(str);
    if (parts.length && vals.every((v) => v !== null)) return vals;
  }
  if (a.startsWith('{')) {
    const m = /\bpath\s*:\s*('[^']*'|"[^"]*"|\[[^\]]*\])/.exec(a);
    if (m) return decoratorPaths(m[1], where);
  }
  failures.push(`unparseable route decorator at ${where}: (${a.slice(0, 80)}) — use a literal path or teach check-openapi-routes.mjs the new shape`);
  return [];
}

function parseFile(file) {
  const src = stripComments(readFileSync(file, 'utf8'));
  const mask = maskLiterals(src);
  const imports = new Map();
  for (const m of src.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+['"](\.[^'"]+)['"]/g)) {
    const target = resolve(dirname(file), m[2]);
    const targetFile = [target, `${target}.ts`, join(target, 'index.ts')].find((c) => existsSync(c));
    for (const part of m[1].split(',')) {
      const p = part.trim().replace(/^type\s+/, '');
      if (!p) continue;
      const [exported, local] = p.split(/\s+as\s+/).map((s) => s.trim());
      if (targetFile) imports.set(local || exported, { file: targetFile, exported });
    }
  }

  const classes = [];
  for (const m of mask.matchAll(/(?:^|\n)\s*(?:export\s+)?(?:default\s+)?(abstract\s+)?class\s+(\w+)/g)) {
    const name = m[2];
    let i = m.index + m[0].length;
    let angle = 0;
    let head = '';
    while (i < src.length) {
      const c = mask[i];
      if (c === '<') angle++;
      else if (c === '>') angle--;
      else if (c === '{' && angle === 0) break;
      else if (c === ';' && angle === 0) break;
      head += c; i++;
    }
    if (mask[i] !== '{') continue;
    const end = matchBracket(mask, i);
    if (end < 0) { failures.push(`unbalanced class body: ${rel(file)}:${lineOf(src, m.index)} class ${name}`); continue; }
    const base = /\bextends\s+(\w+)/.exec(head)?.[1] || null;
    classes.push({
      file, name, abstract: Boolean(m[1]), base, start: m.index, bodyStart: i, bodyEnd: end,
      prefixes: null, routes: new Map(), methods: new Set(),
    });
  }

  for (const m of mask.matchAll(/@Controller\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const end = matchBracket(mask, open);
    if (end < 0) { failures.push(`unbalanced @Controller at ${rel(file)}:${lineOf(src, m.index)}`); continue; }
    const owner = classes.find((c) => c.start > m.index);
    if (!owner) { failures.push(`@Controller with no following class at ${rel(file)}:${lineOf(src, m.index)}`); continue; }
    owner.prefixes = decoratorPaths(src.slice(open + 1, end - 1), `${rel(file)}:${lineOf(src, m.index)} @Controller`);
  }

  const METHODS = { Get: 'GET', Post: 'POST', Put: 'PUT', Patch: 'PATCH', Delete: 'DELETE', All: 'ALL', Head: 'HEAD', Options: 'OPTIONS', Sse: 'GET' };
  for (const cls of classes) {
    const body = mask.slice(cls.bodyStart, cls.bodyEnd);
    const codeBody = src.slice(cls.bodyStart, cls.bodyEnd);
    for (const m of body.matchAll(/(?:^|[};])\s*(?:(?:public|private|protected|static|async|override|readonly|abstract)\s+)*(\w+)\s*(?:<[^(){}]*>)?\s*\(/g)) {
      if (!['if', 'for', 'while', 'switch', 'catch', 'return', 'constructor', 'super'].includes(m[1])) cls.methods.add(m[1]);
    }
    for (const m of body.matchAll(/@(Get|Post|Put|Patch|Delete|All|Head|Options|Sse)\s*\(/g)) {
      const at = cls.bodyStart + m.index;
      const before = body.slice(0, m.index);
      let depth = 0;
      for (const c of before) { if (c === '{') depth++; else if (c === '}') depth--; }
      if (depth !== 1) continue;
      const open = m.index + m[0].length - 1;
      const end = matchBracket(body, open);
      if (end < 0) { failures.push(`unbalanced @${m[1]} at ${rel(file)}:${lineOf(src, at)}`); continue; }
      const paths = decoratorPaths(codeBody.slice(open + 1, end - 1), `${rel(file)}:${lineOf(src, at)} @${m[1]}`);
      let rest = body.slice(end);
      for (;;) {
        const d = /^\s*@\w+\s*\(/.exec(rest);
        if (!d) break;
        const dEnd = matchBracket(rest, d[0].length - 1);
        if (dEnd < 0) break;
        rest = rest.slice(dEnd);
      }
      const methodName = /^\s*(?:(?:public|private|protected|static|async|override)\s+)*(\w+)\s*\(/.exec(rest)?.[1] || `?${lineOf(src, at)}`;
      const ops = paths.map((p) => ({ method: METHODS[m[1]], path: p, where: `${rel(file)}:${lineOf(src, at)} ${cls.name}.${methodName}` }));
      cls.routes.set(methodName, [...(cls.routes.get(methodName) || []), ...ops]);
    }
  }
  return { file, imports, classes };
}

const files = walk(apiSrc);
const parsed = new Map(files.map((f) => [f, parseFile(f)]));
const classKey = (file, name) => `${file}#${name}`;
const byKey = new Map();
for (const { file, classes } of parsed.values()) for (const c of classes) byKey.set(classKey(file, c.name), c);

function resolveBase(cls) {
  if (!cls.base) return null;
  const same = byKey.get(classKey(cls.file, cls.base));
  if (same) return same;
  const imp = parsed.get(cls.file)?.imports.get(cls.base);
  if (imp) return byKey.get(classKey(imp.file, imp.exported)) || null;
  return null;
}

function classRoutes(cls, seen = new Set()) {
  const key = classKey(cls.file, cls.name);
  if (seen.has(key)) { failures.push(`circular class inheritance at ${rel(cls.file)} class ${cls.name}`); return []; }
  seen.add(key);
  let ops = [];
  if (cls.base) {
    const base = resolveBase(cls);
    if (!base) {
      if (cls.prefixes) failures.push(`controller ${cls.name} in ${rel(cls.file)} extends ${cls.base}, which this gate cannot resolve in apps/api/src; inherited routes would be invisible`);
    } else {
      ops = classRoutes(base, seen).filter((op) => !cls.methods.has(op.methodName));
    }
  }
  for (const [methodName, list] of cls.routes) for (const op of list) ops.push({ ...op, methodName });
  return ops;
}

// Nest joins prefix and path with concatPaths: stripEndSlash(a) +
// addLeadingSlash(b); an empty path is the prefix itself.
function joinRoute(prefix, path) {
  let p = `${prefix.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
  p = p.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (!p.startsWith('/')) p = `/${p}`;
  return p || '/';
}
const normalise = (p) => p
  .replace(/\{[^}]+\}/g, '{}')
  .replace(/:(\w+)(\([^)]*\))?\??/g, '{}')
  .replace(/\*(\w+)/g, '{}');

const codeOps = new Map();
for (const { classes } of parsed.values()) {
  for (const cls of classes) {
    if (!cls.prefixes) continue;
    for (const prefix of cls.prefixes) {
      for (const op of classRoutes(cls)) {
        const display = joinRoute(prefix, op.path).replace(/:(\w+)(\([^)]*\))?\??/g, '{$1}');
        const key = `${op.method} ${normalise(display)}`;
        if (!codeOps.has(key)) codeOps.set(key, { display: `${op.method} ${display}`, where: [] });
        codeOps.get(key).where.push(op.where);
      }
    }
  }
}

// Duplicate method+path declarations (MRG-04), shrink-only ratchet against
// duplicate-routes-baseline.txt. Declarations are counted per distinct
// handler site; @All expands to every verb so it collides with a specific
// verb handler on the same path.
const dupOps = new Map(); // "GET /path" -> Set of handler sites
for (const [key, op] of codeOps) {
  const [method, path] = key.split(/ (.*)/s).filter(Boolean);
  const verbs = method === 'ALL'
    ? ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']
    : [method];
  for (const verb of verbs) {
    const dupKey = `${verb} ${path}`;
    if (!dupOps.has(dupKey)) dupOps.set(dupKey, new Set());
    for (const where of op.where) dupOps.get(dupKey).add(where);
  }
}
const duplicateRoutes = new Map(
  [...dupOps].filter(([, sites]) => sites.size > 1),
);
const dupBaselinePath = join(root, 'tools/checks/duplicate-routes-baseline.txt');
const dupBaseline = new Map(); // "GET /path" -> allowed declaration count
if (!existsSync(dupBaselinePath)) {
  failures.push('missing tools/checks/duplicate-routes-baseline.txt — the duplicate-route ratchet baseline must exist (comments only when there are no duplicates)');
} else {
  for (const line of readFileSync(dupBaselinePath, 'utf8').split('\n')) {
    const text = line.replace(/#.*/, '').trim();
    if (!text) continue;
    const m = /^(\d+) (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/\S*)$/.exec(text);
    if (!m) { failures.push(`duplicate-routes-baseline.txt line is not "<count> METHOD /path": ${line.trim()}`); continue; }
    dupBaseline.set(`${m[2]} ${normalise(m[3])}`, Number(m[1]));
  }
}
for (const [key, sites] of [...duplicateRoutes].sort()) {
  const allowed = dupBaseline.get(key);
  if (allowed === undefined) {
    failures.push(`duplicate route ${key} declared ${sites.size} times (${[...sites].join(', ')}) — one owner controller per method+path; port and delete the parallel handler, never baseline a new duplicate`);
  } else if (sites.size > allowed) {
    failures.push(`duplicate route ${key} declared ${sites.size} times, above the baseline count ${allowed} (${[...sites].join(', ')}) — the baseline only shrinks`);
  }
}
for (const [key, allowed] of [...dupBaseline].sort()) {
  const actual = duplicateRoutes.get(key)?.size ?? 0;
  if (actual < allowed) {
    failures.push(`stale duplicate-routes-baseline.txt line: ${allowed} ${key} but only ${actual} declaration(s) remain — lower or delete the line in the same change`);
  }
}

const contract = readFileSync(join(root, 'contracts/openapi.yaml'), 'utf8');
const contractOps = new Map();
let currentPath = null;
for (const line of contract.split('\n')) {
  const p = /^ {2}(\/\S+):\s*$/.exec(line);
  if (p) { currentPath = p[1]; continue; }
  if (/^\S/.test(line)) currentPath = null;
  const m = /^ {4}(get|post|put|patch|delete|head|options):/.exec(line);
  if (m && currentPath) {
    contractOps.set(`${m[1].toUpperCase()} ${normalise(currentPath)}`, `${m[1].toUpperCase()} ${currentPath}`);
  }
}

const baselinePath = join(root, 'tools/checks/openapi-routes-baseline.txt');
const baseline = new Map();
if (existsSync(baselinePath)) {
  for (const line of readFileSync(baselinePath, 'utf8').split('\n')) {
    const text = line.replace(/#.*/, '').trim();
    if (!text) continue;
    const m = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS) (\/\S+)$/.exec(text);
    if (!m) { failures.push(`openapi-routes-baseline.txt line is not "METHOD /path": ${line.trim()}`); continue; }
    baseline.set(`${m[1]} ${normalise(m[2])}`, text);
  }
}

for (const [key, op] of [...codeOps].sort()) {
  if (!contractOps.has(key)) {
    failures.push(`served route missing from contracts/openapi.yaml: ${op.display} (${[...new Set(op.where)].join(', ')})`);
  }
}
for (const [key, display] of [...contractOps].sort()) {
  if (!codeOps.has(key) && !baseline.has(key)) {
    failures.push(`contract operation no controller serves: ${display} — serve it, remove it, or document it in tools/checks/openapi-routes-baseline.txt`);
  }
}
for (const [key, text] of [...baseline].sort()) {
  if (!contractOps.has(key)) failures.push(`stale openapi-routes-baseline.txt line (not in the contract): ${text} — delete it`);
  else if (codeOps.has(key)) failures.push(`stale openapi-routes-baseline.txt line (a controller serves it now): ${text} — delete it`);
}

if (failures.length) {
  console.error(`openapi routes gate: ${failures.length} failure(s)`);
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
console.log(`openapi routes gate: OK (${codeOps.size} served operations in the contract, ${contractOps.size} contract operations, ${baseline.size} documented contract-only, ${duplicateRoutes.size} duplicate routes at or below baseline)`);
