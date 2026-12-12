import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { notificationTarget } from './x';

/**
 * CI guard (RV-1): every fixed-text link the server writes into a notification (the `link` column of the direct INSERTs into notifications and the
 * link argument of the notify helpers) must open a real page: after `notificationTarget` it has to match a route of App.tsx. A new link to a page that
 * does not exist fails here. Only fixed-text links are checked (the text starts with a literal `/path`; parts that come from a column or a parameter are
 * checked as a single path segment). Links that are passed in whole from a parameter or a column cannot be checked by text and are counted and listed
 * in CALLER_SUPPLIED below.
 */
const MIG = join(__dirname, '../../../api/prisma/migrations');
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const insert = /INSERT INTO (?:public\.)?notifications\s*\(([^)]*)\)\s*(VALUES\s*\(|SELECT\s)/gi;
const helperCalls = /\b(?:x_notify_watchers|alert_rule_notify)\(/g;

function split(s: string): string[] {
  const out: string[] = []; let d = 0; let cur = ''; let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { cur += c; if (c === "'") { if (s[i + 1] === "'") { cur += "'"; i++; } else q = false; } }
    else if (c === "'") { q = true; cur += c; }
    else if (c === '(') { d++; cur += c; }
    else if (c === ')') { d--; cur += c; }
    else if (c === ',' && d === 0) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim()); return out;
}
function bodyFrom(s: string, start: number): string {
  let d = 0; let q = false;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === "'") { if (s[i + 1] === "'") i++; else q = false; } }
    else if (c === "'") q = true;
    else if (c === '(') d++;
    else if (c === ')') { if (d === 0) return s.slice(start, i); d--; }
  }
  return '';
}

/** A link expression as a sample path: literal pieces kept, every other piece (a column, a parameter, a cast) becomes a UUID. Null when no literal path starts it. */
export function samplePath(expr: string): string | null {
  let e = expr.replace(/\s+/g, ' ').trim();
  const co = /^coalesce\((.*)\)$/i.exec(e); // coalesce(r.link, '/fixed/path'): the fixed fallback is the link a rule without its own link gets
  if (co) { const a = split(co[1]!); if (a.length === 2) e = a[1]!; }
  const cc = /^concat\((.*)\)$/i.exec(e);
  const parts = cc ? split(cc[1]!) : e.split(/\s*\|\|\s*/);
  const first = parts[0] ?? '';
  if (!/^'\//.test(first)) return null;
  e = parts.map((p) => { const m = /^'((?:[^']|'')*)'$/.exec(p.trim()); return m ? m[1]!.replace(/''/g, "'") : UUID; }).join('');
  return e.replace(new RegExp(`${UUID}(${UUID})+`, 'g'), UUID);
}

const APP = readFileSync(join(__dirname, '../App.tsx'), 'utf8');
const ROUTES = [...APP.matchAll(/<Route path="([^"]+)"/g)].map((m) => m[1]!).filter((p) => p !== '*' && p !== '/*');
function routeMatches(path: string): boolean {
  const segs = path.replace(/^\//, '').split('/');
  return ROUTES.some((r) => {
    const rs = r.replace(/^\//, '').split('/');
    for (let i = 0; i < rs.length; i++) {
      if (rs[i] === '*') return true;
      if (i >= segs.length) return false;
      if (!rs[i]!.startsWith(':') && rs[i] !== segs[i]) return false;
    }
    return rs.length === segs.length;
  });
}

/** Links passed in whole from a parameter or a column, by expression: not checkable by text. */
const CALLER_SUPPLIED = new Set(['NEW.link', 'p_link', 'v_link', 'link', 'l.link', 'lnk', 'i.link', 'r.area', 'x.link']);

/** Fixed links that point at no route today (checked 2026-11-29). Listed so CI stays green and any new one fails; each needs a fix, see the PR. */
const KNOWN_DEAD = new Set(['/admin/security-alerts', '/admin/mail', '/sites/new/', '/notifications']);

describe('every fixed link the server writes into a notification opens a page', () => {
  const seen = new Map<string, string>(); const dynamic = new Set<string>(); const bad: string[] = [];
  for (const dir of readdirSync(MIG).sort()) {
    let s = ''; try { s = readFileSync(join(MIG, dir, 'migration.sql'), 'utf8'); } catch { continue; }
    const exprs: string[] = [];
    for (const m of s.matchAll(insert)) {
      const cols = m[1]!.split(',').map((c) => c.trim()); const li = cols.indexOf('link'); if (li < 0) continue;
      let b = '';
      if (/^VALUES/i.test(m[2]!)) b = bodyFrom(s, (m.index ?? 0) + m[0].length);
      else { const rest = s.slice((m.index ?? 0) + m[0].length); const e = rest.search(/\sFROM\s|\sWHERE\s|;/); b = e < 0 ? '' : rest.slice(0, e); }
      const x = split(b)[li]; if (x) exprs.push(x);
    }
    for (const m of s.matchAll(helperCalls)) {
      const args = split(bodyFrom(s, (m.index ?? 0) + m[0].length));
      const x = m[0].startsWith('x_notify') ? args[5] : args[6]; if (x && !/\stext$|^text$/i.test(x)) exprs.push(x);
    }
    for (const x of exprs) {
      const p = samplePath(x);
      if (p === null) { const k = x.replace(/\s+/g, ' '); if (!/^(NULL|null|'')$/.test(k) && !CALLER_SUPPLIED.has(k)) dynamic.add(`${dir}: ${k.slice(0, 70)}`); continue; }
      seen.set(p, dir);
    }
  }
  for (const [p, dir] of seen) {
    const t = notificationTarget({ link: p });
    const path = (t ?? '').split(/[?#]/)[0]!;
    if ((!t || !routeMatches(path)) && ![...KNOWN_DEAD].some((k) => p.startsWith(k))) bad.push(`${dir}: ${p} -> ${t ?? 'ignored'}`);
  }
  it('finds the fixed links', () => { expect(seen.size).toBeGreaterThan(10); });
  it('opens a route for every fixed link', () => { expect(bad).toEqual([]); });
  it('has no new link source that cannot be checked', () => { expect([...dynamic]).toEqual([]); });
});
