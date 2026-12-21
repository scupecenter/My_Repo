#!/usr/bin/env node
/**
 * Index-evidence gate (PERF-20261213-11): indexes only for proven actual slow
 * queries, with before/after measurement of both read gain and write cost.
 * No speculative indexes: a candidate without measured evidence is rejected
 * with the missing evidence named, never silently accepted.
 *
 * Input (JSON file argument or stdin): one candidate or an array:
 * {
 *   "name": "idx_sites_project_status",
 *   "table": "sites",
 *   "query": "SELECT ... (normalized, no literal values)",
 *   "evidence": { "calls": 1200, "mean_ms": 180, "total_share_pct": 12.5,
 *                 "source": "pg_stat_statements", "window_days": 7 },
 *   "before": { "read_ms": 180, "write_ms": 4.0 },
 *   "after":  { "read_ms": 12,  "write_ms": 4.6, "index_size_mb": 42 },
 *   "thresholds": { "min_calls": 100, "min_mean_ms": 50,
 *                   "min_read_gain_pct": 30, "max_write_cost_pct": 25,
 *                   "max_index_size_mb": 2048 }
 * }
 * Exit 0 when every candidate is accepted, 1 when any is rejected,
 * 2 on unreadable input. Verdicts print as JSON lines, reasons included.
 */
import { readFileSync } from 'node:fs';

export const DEFAULT_THRESHOLDS = {
  min_calls: 100,
  min_mean_ms: 50,
  min_read_gain_pct: 30,
  max_write_cost_pct: 25,
  max_index_size_mb: 2048,
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function evaluateIndexCandidate(candidate) {
  const reasons = [];
  const c = candidate ?? {};
  const th = { ...DEFAULT_THRESHOLDS, ...(c.thresholds ?? {}) };
  const ev = c.evidence ?? {};
  const before = c.before ?? {};
  const after = c.after ?? {};

  if (!c.name || !c.table) reasons.push('candidate must name the index and its table');
  if (!c.query) reasons.push('no normalized slow query recorded: speculative index refused');

  const calls = num(ev.calls);
  const meanMs = num(ev.mean_ms);
  if (calls === null || meanMs === null) {
    reasons.push('missing measured evidence (calls/mean_ms from pg_stat_statements): speculative index refused');
  } else {
    if (calls < th.min_calls) reasons.push(`calls ${calls} below evidence threshold ${th.min_calls}`);
    if (meanMs < th.min_mean_ms) reasons.push(`mean ${meanMs}ms below slow-query threshold ${th.min_mean_ms}ms`);
  }
  if (ev.source !== 'pg_stat_statements') {
    reasons.push('evidence source must be pg_stat_statements (measured, not guessed)');
  }

  const readBefore = num(before.read_ms);
  const readAfter = num(after.read_ms);
  const writeBefore = num(before.write_ms);
  const writeAfter = num(after.write_ms);
  let readGainPct = null;
  let writeCostPct = null;
  if (readBefore === null || readAfter === null || readBefore <= 0) {
    reasons.push('missing before/after read measurement');
  } else {
    readGainPct = ((readBefore - readAfter) / readBefore) * 100;
    if (readGainPct < th.min_read_gain_pct) {
      reasons.push(`read gain ${readGainPct.toFixed(1)}% below required ${th.min_read_gain_pct}%`);
    }
  }
  if (writeBefore === null || writeAfter === null || writeBefore <= 0) {
    reasons.push('missing before/after write-cost measurement');
  } else {
    writeCostPct = ((writeAfter - writeBefore) / writeBefore) * 100;
    if (writeCostPct > th.max_write_cost_pct) {
      reasons.push(`write cost +${writeCostPct.toFixed(1)}% above budget ${th.max_write_cost_pct}%`);
    }
  }
  const sizeMb = num(after.index_size_mb);
  if (sizeMb === null) reasons.push('missing measured index size');
  else if (sizeMb > th.max_index_size_mb) {
    reasons.push(`index size ${sizeMb}MB above budget ${th.max_index_size_mb}MB`);
  }

  return {
    name: c.name ?? null,
    table: c.table ?? null,
    accepted: reasons.length === 0,
    read_gain_pct: readGainPct === null ? null : Number(readGainPct.toFixed(2)),
    write_cost_pct: writeCostPct === null ? null : Number(writeCostPct.toFixed(2)),
    reasons,
  };
}

export function evaluateAll(input) {
  const list = Array.isArray(input) ? input : [input];
  return list.map(evaluateIndexCandidate);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let raw;
  try {
    raw = process.argv[2] ? readFileSync(process.argv[2], 'utf8') : readFileSync(0, 'utf8');
    const verdicts = evaluateAll(JSON.parse(raw));
    for (const v of verdicts) console.log(JSON.stringify(v));
    process.exit(verdicts.every((v) => v.accepted) ? 0 : 1);
  } catch (e) {
    console.error(`index-evidence: unreadable input: ${e.message}`);
    process.exit(2);
  }
}
