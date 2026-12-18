#!/usr/bin/env node
/**
 * HOLD-VISUAL-L3: checklist automation for the visual inspection Level 3 (worksheet: visual-l3-worksheet.md).
 *
 * Commands:
 *   node pmis/tools/final-tests/visual-l3.mjs inventory [--app <App.tsx>] [--out <matrix.csv>]
 *     Parses the web app's routes (apps/web/src/App.tsx: the guest tree and the staff tree) and writes the blank
 *     inspection matrix: one row per screen x state x language x theme x viewport. Print/export views are their own
 *     state rows on screens that have them (marked in the inventory header comments); SiteConnect surface rows are
 *     added at execution time (that surface is not routed from this App.tsx).
 *   node pmis/tools/final-tests/visual-l3.mjs verify [--matrix <matrix.csv>] [--defects <defects.csv>]
 *     Validates the filled matrix and the defect register against the sign-off rules and prints a summary.
 *     Exit 0 only when the review is complete and no critical/high defect is open.
 *   node pmis/tools/final-tests/visual-l3.mjs summary [--matrix <matrix.csv>] [--defects <defects.csv>]
 *     Prints the counts only (for the sign-off block), never fails.
 *
 * Matrix columns: screen,state,lang,theme,viewport,result,sha,defect,note
 *   result: PASS | FAIL | N-A (empty = not inspected yet)
 *   sha:    the candidate build the row was inspected on
 *   defect: the defect id when result is FAIL
 *   note:   rationale, required when result is N-A
 * Defects columns: id,severity,screen,description,status,owner,accepted_by,accepted_date
 *   severity: critical | high | medium | low
 *   status:   open | fixed | retested-pass | accepted
 *
 * Sign-off rules (from the HOLD-VISUAL-L3 executor detail):
 *   - 100% of in-scope screens/flows/states inspected: every matrix row has a result.
 *   - Zero open critical/high visual defects: a critical/high row may only end fixed + retested-pass, never open,
 *     never accepted.
 *   - Medium/low defects are fixed, or formally accepted with an owner and a date.
 *   - Every row names the candidate SHA it was inspected on.
 *
 * Zero dependencies (node only). No network. The script never touches the repo outside the two CSV files named on
 * the command line, and it never runs at build or CI time: it is an end-phase review aid.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const STATES = ['default', 'empty', 'loading', 'error', 'permission-denied'];
const LANGS = ['en', 'ar'];
const THEMES = ['light', 'dark'];
const VIEWPORTS = ['desktop-1440x900', 'mobile-375x812'];
const RESULTS = new Set(['PASS', 'FAIL', 'N-A']);
const SEVERITIES = new Set(['critical', 'high', 'medium', 'low']);
const STATUSES = new Set(['open', 'fixed', 'retested-pass', 'accepted']);

// ---------------------------------------------------------------- args
function argOf(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const cmd = process.argv[2];
if (!['inventory', 'verify', 'summary'].includes(cmd ?? '')) {
  console.error('usage: visual-l3.mjs inventory|verify|summary [--app <App.tsx>] [--matrix <csv>] [--defects <csv>] [--out <csv>]');
  process.exit(2);
}

// ---------------------------------------------------------------- tiny CSV (quoted when needed; one record per line)
const csvCell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
function parseCsv(text, file) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQ = false;
  let line = 1;
  const pushRow = () => {
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') inQ = false;
      else cell += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      cell = '';
      pushRow();
      line++;
    } else if (c !== '\r') cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    pushRow();
  }
  if (rows.length === 0) {
    console.error(`${file}: empty file`);
    process.exit(2);
  }
  return rows;
}

// ---------------------------------------------------------------- route inventory (static read of App.tsx)
function routesFrom(appPath) {
  const src = readFileSync(appPath, 'utf8');
  const out = [];
  const stack2 = [];
  const re2 = /(<Route\b[^>]*?\/?>|<\/Route>)/g;
  while ((m = re2.exec(src))) {
    if (m[1] === '</Route>') {
      stack2.pop();
      continue;
    }
    const attrs = m[1];
    const selfClosing = /\/>$/.test(attrs);
    const p = /\bpath="([^"]+)"/.exec(attrs)?.[1] ?? null;
    const isIndex = /\bindex\b/.test(attrs);
    if (!p && !isIndex) {
      if (!selfClosing) stack2.push(null);
      continue;
    }
    const parent = stack2.length ? stack2[stack2.length - 1] : null;
    const full = isIndex ? (parent ?? '') : [parent, p].filter(Boolean).join('/');
    out.push(isIndex ? (parent ? `/${parent}` : '/') : `/${full}`);
    if (!selfClosing) stack2.push(full);
  }
  return [...new Set(out)];
}

function cmdInventory() {
  const appPath = argOf('app', new URL('../../apps/web/src/App.tsx', import.meta.url).pathname);
  const out = argOf('out', new URL('./visual-l3-matrix.csv', import.meta.url).pathname);
  const routes = routesFrom(appPath).filter((r) => !r.includes('*'));
  const header = 'screen,state,lang,theme,viewport,result,sha,defect,note';
  const lines = [header];
  for (const screen of routes) {
    for (const state of STATES) {
      for (const lang of LANGS) {
        for (const theme of THEMES) {
          for (const viewport of VIEWPORTS) {
            lines.push([screen, state, lang, theme, viewport, '', '', '', ''].map(csvCell).join(','));
          }
        }
      }
    }
  }
  writeFileSync(out, lines.join('\n') + '\n');
  console.log(`inventory: ${routes.length} screens, ${lines.length - 1} matrix rows -> ${out}`);
  console.log('screens:');
  for (const r of routes) console.log(`  ${r}`);
}

// ---------------------------------------------------------------- matrix + defects
function loadMatrix(file) {
  const rows = parseCsv(readFileSync(file, 'utf8'), file);
  const head = rows[0].join(',');
  if (head !== 'screen,state,lang,theme,viewport,result,sha,defect,note') {
    console.error(`${file}: header must be screen,state,lang,theme,viewport,result,sha,defect,note (got: ${head})`);
    process.exit(2);
  }
  return rows.slice(1).map((r, i) => ({
    line: i + 2,
    screen: r[0] ?? '',
    state: r[1] ?? '',
    lang: r[2] ?? '',
    theme: r[3] ?? '',
    viewport: r[4] ?? '',
    result: (r[5] ?? '').trim(),
    sha: (r[6] ?? '').trim(),
    defect: (r[7] ?? '').trim(),
    note: (r[8] ?? '').trim(),
  }));
}

function loadDefects(file) {
  const rows = parseCsv(readFileSync(file, 'utf8'), file);
  const head = rows[0].join(',');
  if (head !== 'id,severity,screen,description,status,owner,accepted_by,accepted_date') {
    console.error(`${file}: header must be id,severity,screen,description,status,owner,accepted_by,accepted_date (got: ${head})`);
    process.exit(2);
  }
  return rows.slice(1).map((r, i) => ({
    line: i + 2,
    id: (r[0] ?? '').trim(),
    severity: (r[1] ?? '').trim(),
    screen: r[2] ?? '',
    description: r[3] ?? '',
    status: (r[4] ?? '').trim(),
    owner: (r[5] ?? '').trim(),
    accepted_by: (r[6] ?? '').trim(),
    accepted_date: (r[7] ?? '').trim(),
  }));
}

function check(matrix, defects) {
  const problems = [];
  const byId = new Map(defects.map((d) => [d.id, d]));
  for (const d of defects) {
    if (!d.id) problems.push(`defects line ${d.line}: empty id`);
    if (!SEVERITIES.has(d.severity)) problems.push(`defects line ${d.line} (${d.id || '?'}): severity must be one of ${[...SEVERITIES].join('/')}`);
    if (!STATUSES.has(d.status)) problems.push(`defects line ${d.line} (${d.id || '?'}): status must be one of ${[...STATUSES].join('/')}`);
    if ((d.severity === 'critical' || d.severity === 'high') && d.status !== 'retested-pass') {
      problems.push(`defects line ${d.line} (${d.id || '?'}): ${d.severity} must end fixed and retested-pass, got "${d.status}"`);
    }
    if ((d.severity === 'medium' || d.severity === 'low') && d.status === 'accepted' && (!d.accepted_by || !d.accepted_date)) {
      problems.push(`defects line ${d.line} (${d.id || '?'}): an accepted ${d.severity} needs accepted_by and accepted_date`);
    }
    if (d.status === 'open') problems.push(`defects line ${d.line} (${d.id || '?'}): still open`);
  }
  let pending = 0;
  const seen = new Set();
  for (const r of matrix) {
    const key = `${r.screen}|${r.state}|${r.lang}|${r.theme}|${r.viewport}`;
    if (seen.has(key)) problems.push(`matrix line ${r.line}: duplicate row ${key}`);
    seen.add(key);
    if (r.result === '') {
      pending++;
      continue;
    }
    if (!RESULTS.has(r.result)) problems.push(`matrix line ${r.line} (${key}): result must be PASS/FAIL/N-A, got "${r.result}"`);
    if (r.result && !r.sha) problems.push(`matrix line ${r.line} (${key}): the candidate sha is missing`);
    if (r.result === 'FAIL' && !r.defect) problems.push(`matrix line ${r.line} (${key}): FAIL without a defect id`);
    if (r.result === 'FAIL' && r.defect && !byId.has(r.defect)) problems.push(`matrix line ${r.line} (${key}): defect ${r.defect} is not in the register`);
    if (r.result === 'N-A' && !r.note) problems.push(`matrix line ${r.line} (${key}): N-A without a rationale in note`);
    if (r.result !== 'FAIL' && r.defect) problems.push(`matrix line ${r.line} (${key}): a defect id on a ${r.result} row`);
  }
  return { problems, pending, rows: matrix.length };
}

function printSummary(matrix, defects, meta) {
  const byResult = {};
  for (const r of matrix) byResult[r.result || '(pending)'] = (byResult[r.result || '(pending)'] ?? 0) + 1;
  const bySev = {};
  for (const d of defects) bySev[`${d.severity}/${d.status}`] = (bySev[`${d.severity}/${d.status}`] ?? 0) + 1;
  console.log(`matrix: ${meta.rows} rows - ${Object.entries(byResult).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}`);
  console.log(`defects: ${defects.length} - ${Object.entries(bySev).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}`);
  console.log(`pending inspection: ${meta.pending} rows`);
}

function cmdVerifyOrSummary(verify) {
  const matrixFile = argOf('matrix', new URL('./visual-l3-matrix.csv', import.meta.url).pathname);
  const defectsFile = argOf('defects', new URL('./visual-l3-defects.csv', import.meta.url).pathname);
  const matrix = loadMatrix(matrixFile);
  const defects = loadDefects(defectsFile);
  const meta = check(matrix, defects);
  printSummary(matrix, defects, meta);
  if (!verify) return;
  if (meta.pending > 0) console.log(`INCOMPLETE: ${meta.pending} row(s) have no result yet.`);
  for (const p of meta.problems) console.log(`PROBLEM: ${p}`);
  if (meta.pending === 0 && meta.problems.length === 0) {
    console.log('READY FOR SIGN-OFF: every row inspected, no open critical/high, medium/low closed or formally accepted.');
    process.exit(0);
  }
  process.exit(1);
}

if (cmd === 'inventory') cmdInventory();
else cmdVerifyOrSummary(cmd === 'verify');
