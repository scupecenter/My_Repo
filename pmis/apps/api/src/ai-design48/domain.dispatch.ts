/**
 * Service wiring for the domain slice (AI-06.02, AI-06.03, AI-06.06,
 * AI-08.02, AI-08.03, AI-08.04, AI-08.05, AI-09.01, AI-09.03, AI-09.05,
 * AI-10.02): one dispatch table the HTTP service calls after the permission
 * check. AI proposes, these engines compute, a human approves; records
 * arrive RLS-scoped from the caller, no new tables, no new RLS surface.
 */
import {
  DOMAIN_PERMISSIONS, coverageGaps, diffClauses, duplicateInvoices, haversineKm,
  obligationAlerts, ocrLanguage, ocrReview, parseSpatialQuery, photoQc,
  resourceConflicts, riskFollowUps, scheduleProposal, syncDecision, threeWayMatch,
} from './domain';
import type { Booking, Clause, Obligation, OcrWord, PhotoMeta, ProcLine, RiskLink, SchedTask } from './domain';

type Body = Record<string, unknown>;
const v = <T,>(body: Body, key: string): T => {
  if (!(key in body)) throw new Error(`missing field ${key}`);
  return body[key] as T;
};

export const DOMAIN_SURFACE = {
  group: 'domain',
  items: ['AI-06.02', 'AI-06.03', 'AI-06.06', 'AI-08.02', 'AI-08.03', 'AI-08.04', 'AI-08.05', 'AI-09.01', 'AI-09.03', 'AI-09.05', 'AI-10.02'],
  route: 'ai/design48/domain',
  module: 'ai',
  permissions: DOMAIN_PERMISSIONS,
  settings: { ocrReviewThreshold: 0.85, obligationWarnDays: 30, procurementTolerance: 0.01 },
  operations: [
    'diff-clauses', 'obligation-alerts', 'ocr-review', 'photo-qc', 'spatial-query',
    'coverage-gaps', 'sync-decision', 'schedule-proposal', 'resource-conflicts',
    'risk-follow-ups', 'three-way-match',
  ],
  outOfScope: ['does not write contract, schedule or procurement records', 'proposals need human approval'],
} as const;

export const DOMAIN_WRITE_OPS: string[] = [];

export function dispatchDomain(op: string, body: Body): unknown {
  switch (op) {
    case 'diff-clauses': return diffClauses(v<Clause[]>(body, 'before'), v<Clause[]>(body, 'after'));
    case 'obligation-alerts':
      return { alerts: obligationAlerts(v<Obligation[]>(body, 'obligations'), v<string>(body, 'now'), (body.warnDays as number) ?? 30) };
    case 'ocr-review': {
      const words = v<OcrWord[]>(body, 'words');
      return { ...ocrReview(words, (body.threshold as number) ?? 0.85), language: ocrLanguage(words.map((w) => w.text).join(' ')) };
    }
    case 'photo-qc':
      return photoQc(v<PhotoMeta>(body, 'photo'), (body.prior as PhotoMeta[]) ?? [],
        body.expected as { lat: number; lng: number; at: string } | undefined);
    case 'spatial-query': {
      const query = parseSpatialQuery(v<string>(body, 'text'));
      const near = body.near as { lat: number; lng: number } | undefined;
      const point = body.point as { lat: number; lng: number } | undefined;
      return { query, distanceKm: near && point ? haversineKm(near, point) : undefined };
    }
    case 'coverage-gaps':
      return coverageGaps(v<Array<{ id: string; covered: boolean }>>(body, 'cells'), v<string>(body, 'source'));
    case 'sync-decision':
      return { decision: syncDecision(v(body, 'local'), v(body, 'server')) };
    case 'schedule-proposal': return scheduleProposal(v<SchedTask[]>(body, 'tasks'), v<string>(body, 'start'));
    case 'resource-conflicts':
      return { conflicts: resourceConflicts(v<Booking[]>(body, 'bookings'), (body.skills as Record<string, string[]>) ?? {}) };
    case 'risk-follow-ups': return { followUps: riskFollowUps(v<RiskLink[]>(body, 'links'), v<string>(body, 'now')) };
    case 'three-way-match': {
      const invoices = (body.invoices as Array<{ id: string; supplier: string; number: string; amount: number }>) ?? [];
      return {
        ...threeWayMatch(v<ProcLine[]>(body, 'order'), v<ProcLine[]>(body, 'receipt'), v<ProcLine[]>(body, 'invoice'),
          (body.tolerance as number) ?? 0.01),
        duplicateInvoices: duplicateInvoices(invoices),
      };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
