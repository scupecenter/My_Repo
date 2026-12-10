#!/usr/bin/env node
// Report-only: splits a list of open changes into check batches (5 or 10 at a time, priority first, a stacked change after the change it stacks on).
// Input (stdin or --file): one change per line, `number priority [base_number]`; priority 1 is the first to check, a higher number waits. Lines starting with # are ignored.
//   node pmis/tools/checks/merge-batches.mjs --size 5 --file queue.txt
// Output: batch 1..n, each a list of change numbers. It reads no repository and starts no check. See docs/ops/merge-batching.md.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const size = Number(opt('--size', '5'));
if (![5, 10].includes(size)) { console.error('--size is 5 or 10'); process.exit(2); }
const text = readFileSync(opt('--file', 0), 'utf8');
const rows = text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).map((l) => {
  const [n, p, b] = l.split(/\s+/);
  return { n: Number(n), p: Number(p), b: b ? Number(b) : null };
});
const byN = new Map(rows.map((r) => [r.n, r]));
const done = new Set();
const order = [];
const place = (r, seen = new Set()) => {
  if (done.has(r.n) || seen.has(r.n)) return;
  seen.add(r.n);
  if (r.b && byN.has(r.b)) place(byN.get(r.b), seen); // the base goes first, whatever its own priority
  done.add(r.n);
  order.push(r.n);
};
for (const r of [...rows].sort((a, b) => a.p - b.p || a.n - b.n)) place(r);
for (let i = 0; i < order.length; i += size) console.log(`batch ${i / size + 1}: ${order.slice(i, i + size).join(' ')}`);
console.log(`${order.length} changes, ${Math.ceil(order.length / size)} batches of ${size}`);
