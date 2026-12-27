/**
 * Connect Mobile schedule-sync surface (package 36, point 9): the summary
 * the mobile shell renders from GET /settings/integrations/external/schedule/links.
 * Provider, counts and run states only — never a token or file payload.
 */

export interface MobileScheduleRun {
  provider: string;
  projectKey: string;
  direction: string;
  status: string;
  receivedAt: string | null;
}

export interface MobileScheduleSummary {
  linksTotal: number;
  runsTotal: number;
  failedRuns: number;
  lastRun: MobileScheduleRun | null;
  nextOffset: number | null;
}

const rec = (v: unknown): Record<string, unknown> =>
  (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : {});
const num = (v: unknown): number =>
  (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown, max = 80): string =>
  (typeof v === 'string' ? v.slice(0, max) : '');

/** Shape the links read model into the mobile summary. Never throws. */
export function mobileScheduleSummary(raw: unknown): MobileScheduleSummary {
  const d = rec(raw);
  const runs = (Array.isArray(d.runs) ? d.runs : []).map(rec);
  const first = runs[0];
  return {
    linksTotal: num(d.total),
    runsTotal: num(d.runs_total),
    failedRuns: runs.filter((r) => r.status === 'failed').length,
    lastRun: first ? {
      provider: str(first.provider, 40),
      projectKey: str(first.project_key, 40),
      direction: str(first.direction, 20),
      status: str(first.status, 40),
      receivedAt: typeof first.received_at === 'string' ? first.received_at : null,
    } : null,
    nextOffset: typeof d.next_offset === 'number' ? d.next_offset : null,
  };
}
