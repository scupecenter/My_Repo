import { Prisma } from '@prisma/client';
import type { Tx } from '../db/db.service';
import { rankedRows, flowsOf, scoreRows, type SiteAgg } from './company-score.core';
import type { CustomFactor, ManualAdjustment, PerfRow, ScoreConfig } from './company-score.engine';
import { buildReport, type Row, type Thresholds } from './contractor-performance.service';

interface JobInputs {
  frozen: boolean; period?: string; thresholds?: Record<string, unknown>;
  perf?: Row[]; sites?: SiteAgg[]; po?: { party_id: string; v: string }[]; counts?: Record<string, number>;
}

/**
 * K7b (migration 1600): the month-end freeze of the company score, run by the daily job (job name company_score_freeze, a context with no person). It reads the score inputs
 * through the definer function company_score_job_inputs (per company measures only), builds the score with the same pure code the screens use, probes the row counts and
 * writes through company_score_freeze_job. Returns the companies written (0 when the month is already frozen). A mismatch in the probe throws, which the job runner records
 * as a failed run and raises as the `job_failed` alert.
 */
export async function freezeLastMonth(tx: Tx): Promise<number> {
  const p = await tx.$queryRaw<{ p: string }[]>(Prisma.sql`SELECT (date_trunc('month', CURRENT_DATE) - interval '1 month')::date::text AS p`);
  const period = p[0]!.p;
  const input = (await tx.$queryRaw<{ j: JobInputs }[]>(Prisma.sql`SELECT company_score_job_inputs(${period}::date) AS j`))[0]!.j;
  if (input.frozen) return 0;
  const sites = input.sites ?? [];
  const perf = input.perf ?? [];
  // The row-count probe: the counts the inputs were read with must be the counts now, and the flow rows cannot hold more tasks than exist.
  const counts = (await tx.$queryRaw<{ j: Record<string, number> }[]>(Prisma.sql`SELECT company_score_job_counts() AS j`))[0]!.j;
  const first = input.counts ?? {};
  for (const k of Object.keys(counts)) {
    if (Number(first[k]) !== Number(counts[k])) throw new Error(`company score inputs changed while reading (${k}: ${first[k]} then ${counts[k]})`);
  }
  if (sites.reduce((n, s) => n + s.tasks, 0) > Number(counts.task_instances ?? 0)) throw new Error('company score inputs read more tasks than exist');
  const cj = (await tx.$queryRaw<{ j: ScoreConfig & Record<string, number> }[]>(Prisma.sql`SELECT company_score_config_json() AS j`))[0]!.j;
  const cfg: ScoreConfig = { weights: cj.weights, adjust_bound: cj.adjust_bound, delay_ceiling: cj.delay_ceiling, grace_days: cj.grace_days, cost_ceiling_pct: cj.cost_ceiling_pct, min_sample: 0 };
  const t = input.thresholds as Thresholds | undefined;
  // The thresholds are the setting contractors.performance (the screens read the same row); a missing one stops the run instead of guessing values.
  if (!t || typeof t.min_sample !== 'number' || !t.snag_overdue_pct || !t.snag_return_pct || !t.quality_fail_pct || !t.contract_expiry_days) throw new Error('the contractor performance thresholds are not set');
  cfg.min_sample = t.min_sample;
  const report = buildReport(perf, t);
  const man = (await tx.$queryRaw<{ j: { adjustments: ManualAdjustment[] } }[]>(Prisma.sql`SELECT company_score_manual_json(NULL::uuid) AS j`))[0]!.j.adjustments;
  const custom = (await tx.$queryRaw<{ j: { factors: CustomFactor[] } }[]>(Prisma.sql`SELECT company_score_custom_json() AS j`))[0]!.j.factors;
  const flows = flowsOf(sites, input.po ?? [], cfg, input.thresholds ?? null);
  const rows = rankedRows(scoreRows(report.items as unknown as PerfRow[], flows, cfg, man, custom));
  const w = (await tx.$queryRaw<{ j: { written: number } }[]>(Prisma.sql`SELECT company_score_freeze_job(${period}::date, ${JSON.stringify(rows)}::jsonb) AS j`))[0]!.j;
  return Number(w.written ?? 0);
}
