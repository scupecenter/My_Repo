#!/usr/bin/env node
// Merge-wave planner: orders open changes into check/merge waves (5 or 10 at a
// time, priority first, every ancestor before the change stacked on it).
// The rename carrier merges absolutely last: it moves pmis/ to sham/, so any
// carrier still editing inside pmis/ must land first. That is carrier #3497
// today; override with --last <number>, or --last none when it has merged.
// Input (stdin or --file): one change per line, `number priority [base_number]`;
// priority 1 is the first to merge, a higher number waits. Lines starting with
// # are ignored. A base outside the queue, a duplicate, a self-stack or a
// cycle is a named error, never a silent reorder: a wrong wave loses work.
//   node pmis/tools/checks/merge-batches.mjs --size 5 --file queue.txt [--json]
// Output: batch 1..n, each a list of change numbers, then the totals line.
// It reads no repository, starts no check and merges nothing; the final-review
// step merges one wave at a time on a full green exact head. See
// docs/ops/merge-batching.md.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const LAST_CARRIER = 3497;

export function parseQueue(text) {
  const rows = [];
  const seen = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    const [n, p, b] = parts.map(Number);
    if (parts.length < 2 || parts.length > 3
      || !Number.isInteger(n) || n <= 0
      || !Number.isInteger(p) || p <= 0
      || (parts.length === 3 && (!Number.isInteger(b) || b <= 0))) {
      throw new Error(`bad queue line: ${line} (want: number priority [base_number])`);
    }
    if (seen.has(n)) throw new Error(`duplicate change ${n} in the queue`);
    if (b === n) throw new Error(`change ${n} is stacked on itself`);
    seen.add(n);
    rows.push({ n, p, b: parts.length === 3 ? b : null });
  }
  return rows;
}

export function planWaves(rows, { size = 5, last = LAST_CARRIER } = {}) {
  if (![5, 10].includes(size)) throw new Error('--size is 5 or 10');
  const byN = new Map(rows.map((r) => [r.n, r]));
  for (const r of rows) {
    if (r.b && !byN.has(r.b)) throw new Error(`change ${r.n} has unknown base ${r.b} (not in the queue)`);
    if (last !== null && r.b === last) {
      throw new Error(`change ${r.n} is stacked on #${last}, which merges absolutely last; restack it on main first`);
    }
  }
  // Kahn topological order: a change is ready once its base is placed; among
  // ready changes the lowest priority number (then lowest number) goes first,
  // so no required ancestor is ever jumped. The last carrier is withheld
  // until every other change is placed, whatever its priority.
  const placed = new Set();
  const order = [];
  const ready = (r) => !placed.has(r.n) && (!r.b || placed.has(r.b));
  while (order.length < rows.length) {
    const candidates = rows
      .filter((r) => ready(r) && r.n !== last)
      .sort((a, b) => a.p - b.p || a.n - b.n);
    const next = candidates[0] ?? (last !== null && byN.has(last) && ready(byN.get(last)) ? byN.get(last) : null);
    if (!next) {
      const stuck = rows.filter((r) => !placed.has(r.n)).map((r) => r.n);
      throw new Error(`cycle in the queue: changes ${stuck.join(', ')} stack on each other and none can merge first`);
    }
    placed.add(next.n);
    order.push(next.n);
  }
  const waves = [];
  for (let i = 0; i < order.length; i += size) waves.push(order.slice(i, i + size));
  return { order, waves };
}

function main(argv) {
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const size = Number(opt('--size', '5'));
  const lastArg = opt('--last', String(LAST_CARRIER));
  const last = lastArg === 'none' ? null : Number(lastArg);
  if (last !== null && (!Number.isInteger(last) || last <= 0)) {
    console.error('--last is a change number or none');
    process.exit(2);
  }
  let plan;
  try {
    plan = planWaves(parseQueue(readFileSync(opt('--file', 0), 'utf8')), { size, last });
  } catch (e) {
    console.error(e.message);
    process.exit(2);
  }
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ size, last, order: plan.order, waves: plan.waves }));
    return;
  }
  plan.waves.forEach((w, i) => console.log(`batch ${i + 1}: ${w.join(' ')}`));
  console.log(`${plan.order.length} changes, ${plan.waves.length} batches of ${size}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2));
}
