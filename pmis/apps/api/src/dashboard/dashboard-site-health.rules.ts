/** R2-15: the site health score behind the chip on the Site page (docs/spec/health-chip.md). Pure rules, no database. */

export type SiteHealthBand = 'green' | 'amber' | 'red';

export interface SiteHealthCounts {
  /** Counting tasks of the site (counts_toward_milestone, not N/A or skipped). */
  tasks_total: number;
  tasks_approved: number;
  /** Document slots of the site and its tasks that are not "not required". */
  docs_total: number;
  docs_approved: number;
  /** Snags of the site that are not cancelled. */
  snags_total: number;
  snags_closed: number;
  /** Counting tasks that have started and are not approved yet. */
  open_tasks: number;
  /** Of the open tasks, those past their due date today. */
  late_tasks: number;
}

export interface SiteHealthFactors {
  tasks: number | null;
  documents: number | null;
  snags: number | null;
  delay: number | null;
}

/** The weight of each factor in the score; the weights of the factors that have a value are re-scaled to 100. */
export const SITE_HEALTH_WEIGHTS = { tasks: 40, documents: 25, snags: 20, delay: 15 } as const;

/** The band edges used when the `dashboard.health_bands` setting is missing or unreadable (the setting's own defaults). */
export const SITE_HEALTH_BANDS_DEFAULT = { green: 85, amber: 70 } as const;

const round1 = (v: number): number => Math.round(v * 10) / 10;
const pct = (part: number, whole: number): number => round1((part * 100) / whole);

/**
 * The score of one site from its counts. A site is not scored yet (score and band null) while it has no counting
 * task, or none of them has started (all locked and none approved). The factors: tasks = approved share of the
 * counting tasks; documents = approved share of the document slots (null when the site has no slot); snags =
 * closed share of the snags (100 when there is none); delay = 100 minus the late share of the open tasks
 * (100 when none is open). The band follows the health index bands of Settings > Dashboard.
 */
export function computeSiteHealth(
  c: SiteHealthCounts,
  bands: { green: number; amber: number },
): { score: number | null; band: SiteHealthBand | null; factors: SiteHealthFactors } {
  const started = c.tasks_total > 0 && (c.tasks_approved > 0 || c.open_tasks > 0);
  const factors: SiteHealthFactors = {
    tasks: started ? pct(c.tasks_approved, c.tasks_total) : null,
    documents: started && c.docs_total > 0 ? pct(c.docs_approved, c.docs_total) : null,
    snags: started ? (c.snags_total > 0 ? pct(c.snags_closed, c.snags_total) : 100) : null,
    delay: started ? (c.open_tasks > 0 ? round1(100 - (c.late_tasks * 100) / c.open_tasks) : 100) : null,
  };
  if (!started) return { score: null, band: null, factors };
  let weighted = 0;
  let weights = 0;
  for (const k of Object.keys(SITE_HEALTH_WEIGHTS) as (keyof typeof SITE_HEALTH_WEIGHTS)[]) {
    const v = factors[k];
    if (v === null) continue;
    weighted += v * SITE_HEALTH_WEIGHTS[k];
    weights += SITE_HEALTH_WEIGHTS[k];
  }
  const score = round1(weighted / weights);
  const band: SiteHealthBand = score >= bands.green ? 'green' : score >= bands.amber ? 'amber' : 'red';
  return { score, band, factors };
}
