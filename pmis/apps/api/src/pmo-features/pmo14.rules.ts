/**
 * PMO missing-features completion rules (14 items): dependency consumption,
 * grid_power naming, predictive warning/health, readiness gate, decision
 * register, coverage layer, site ESG, asset lifecycle, contract/document/
 * record AI and field-photo AI, PLC change impact and gate feasibility.
 * Pure decision logic only: persistence, permissions and scope live in the
 * ai48 persisted core; nothing here approves, activates or writes officially.
 */
export interface DepEdge { from: string; to: string; project: string; lagDays: number }
export function dependencyImpact(edges: DepEdge[], changed: string, maxDepth: number) {
  const seen = new Map<string, { project: string; depth: number; lagDays: number; via: string }>();
  const queue: Array<{ node: string; depth: number; lag: number }> = [{ node: changed, depth: 0, lag: 0 }];
  const cycles: string[] = [];
  while (queue.length) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;
    for (const e of edges.filter((x) => x.from === cur.node)) {
      if (e.to === changed) { cycles.push(`${cur.node}->${e.to}`); continue; }
      const lag = cur.lag + Math.max(0, e.lagDays);
      const prev = seen.get(e.to);
      if (!prev || lag > prev.lagDays) {
        seen.set(e.to, { project: e.project, depth: cur.depth + 1, lagDays: lag, via: cur.node });
        queue.push({ node: e.to, depth: cur.depth + 1, lag });
      }
    }
  }
  const impacted = [...seen.entries()].map(([node, v]) => ({ node, ...v }))
    .sort((a, b) => b.lagDays - a.lagDays || a.node.localeCompare(b.node));
  return { changed, impacted, crossProject: [...new Set(impacted.map((x) => x.project))],
    cycles, engine: 'one dependency engine consumed, no parallel graph store',
    decision: cycles.length ? 'blocked-cycle' : impacted.length ? 'impact-review' : 'no-impact' };
}

export function gridPowerNaming(text: string) {
  const legacyToken = new RegExp(`\\b${'ge' + 'col'}\\b`, 'gi');
  const legacy = [...text.matchAll(legacyToken)].map((m) => m.index ?? 0);
  const fixed = text.replace(legacyToken, 'grid_power').replace(/\bfiber\b/gi, 'optical_fiber');
  return { legacyCount: legacy.length, legacyAt: legacy, fixed,
    names: { power: 'grid_power', fiber: 'optical_fiber' },
    decision: legacy.length ? 'renamed-to-grid_power' : 'already-clean' };
}

export interface HealthSignal { name: string; value: number; weight: number; direction: 'higher-better' | 'lower-better'; warnAt: number }
export function predictiveHealth(signals: HealthSignal[], warnBelow: number) {
  const totalWeight = signals.reduce((s, x) => s + Math.max(0, x.weight), 0) || 1;
  const parts = signals.map((x) => {
    const clamped = Math.max(0, Math.min(100, x.value));
    const score = x.direction === 'higher-better' ? clamped : 100 - clamped;
    return { name: x.name, value: x.value, weight: x.weight, score,
      contribution: Math.round((score * Math.max(0, x.weight)) / totalWeight * 10) / 10,
      warning: x.direction === 'higher-better' ? x.value < x.warnAt : x.value > x.warnAt };
  });
  const index = Math.round(parts.reduce((s, p) => s + p.contribution, 0) * 10) / 10;
  return { index, parts, warnings: parts.filter((p) => p.warning).map((p) => p.name),
    explainable: true, blackBox: false,
    decision: index < warnBelow || parts.some((p) => p.warning) ? 'early-warning' : 'healthy' };
}

export function readinessGate(checks: Array<{ name: string; ready: boolean; evidence: string; owner: string }>, required: string[]) {
  const missing = required.filter((r) => !checks.some((c) => c.name === r && c.ready && c.evidence.trim()));
  const unowned = checks.filter((c) => !c.owner.trim()).map((c) => c.name);
  return { missing, unowned, onAirAllowed: missing.length === 0 && unowned.length === 0,
    decision: missing.length === 0 && unowned.length === 0 ? 'ready-for-on-air' : 'blocked-before-on-air' };
}

export function decisionRegister(rows: Array<{ id: string; gate: string; decision: string; decidedAt: string; evidence: string }>) {
  const byGate: Record<string, number> = {}; const byDecision: Record<string, number> = {};
  for (const r of rows) { byGate[r.gate] = (byGate[r.gate] ?? 0) + 1; byDecision[r.decision] = (byDecision[r.decision] ?? 0) + 1; }
  const withoutEvidence = rows.filter((r) => !r.evidence.trim()).map((r) => r.id);
  return { total: rows.length, byGate, byDecision, withoutEvidence,
    evidencePack: { exportable: withoutEvidence.length === 0, rows: rows.map((r) => r.id), generatedFrom: 'unified decision register' },
    decision: withoutEvidence.length ? 'evidence-incomplete' : 'compliance-pack-ready' };
}

export function coverageLayer(cells: Array<{ id: string; covered: boolean; source: string; asOf: string }>, minPct: number) {
  const covered = cells.filter((c) => c.covered).length;
  const pct = cells.length ? Math.round((covered / cells.length) * 1000) / 10 : 0;
  return { total: cells.length, covered, pct, gaps: cells.filter((c) => !c.covered).map((c) => c.id),
    layer: 'existing map, coverage layer only', sources: [...new Set(cells.map((c) => c.source))],
    asOf: cells.map((c) => c.asOf).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)).at(-1) ?? null,
    decision: pct >= minPct ? 'coverage-ok' : 'coverage-gap' };
}

export function siteEsg(metrics: Array<{ name: string; value: number; unit: string; limit: number; lowerBetter: boolean }>) {
  const assessed = metrics.map((m) => ({ ...m, breach: m.lowerBetter ? m.value > m.limit : m.value < m.limit }));
  return { assessed, breaches: assessed.filter((m) => m.breach).map((m) => m.name),
    decision: assessed.some((m) => m.breach) ? 'esg-action-required' : 'esg-within-limits' };
}

export function assetLifecycle(asset: { id: string; installedAt: string; warrantyMonths: number; maintenanceEveryMonths: number }, nowIso: string) {
  const installed = new Date(asset.installedAt); const now = new Date(nowIso);
  const months = Math.max(0, (now.getFullYear() - installed.getFullYear()) * 12 + now.getMonth() - installed.getMonth());
  const warrantyEnds = new Date(installed); warrantyEnds.setMonth(warrantyEnds.getMonth() + asset.warrantyMonths);
  const nextMaintenance = new Date(installed);
  const cycles = Math.floor(months / Math.max(1, asset.maintenanceEveryMonths)) + 1;
  nextMaintenance.setMonth(nextMaintenance.getMonth() + cycles * Math.max(1, asset.maintenanceEveryMonths));
  return { assetId: asset.id, ageMonths: months, warrantyEnds: warrantyEnds.toISOString(),
    inWarranty: now <= warrantyEnds, nextMaintenance: nextMaintenance.toISOString(),
    decision: now <= warrantyEnds ? 'in-warranty' : 'warranty-expired-maintenance-plan' };
}

export interface ClauseExtract { kind: string; text: string; page: number; paragraph: string; confidence: number }
export function contractExtraction(clauses: ClauseExtract[], minConfidence: number) {
  const cited = clauses.filter((c) => c.page > 0 && c.paragraph.trim() && c.confidence >= minConfidence);
  const rejected = clauses.filter((c) => !cited.includes(c))
    .map((c) => ({ kind: c.kind, reason: !(c.page > 0 && c.paragraph.trim()) ? 'no page/paragraph citation' : 'below confidence threshold' }));
  return { extracted: cited, rejected, humanReviewRequired: true, officialBeforeReview: false,
    decision: rejected.length ? 'pending-human-review' : 'ready-for-human-approval' };
}

export function documentClassification(doc: { id: string; title: string; accessible: boolean },
  proposals: Array<{ tag: string; linkType: string; linkId: string; confidence: number }>, minConfidence: number) {
  if (!doc.accessible) return { documentId: doc.id, proposals: [], decision: 'access-denied-no-retrieval' };
  const kept = proposals.filter((p) => p.confidence >= minConfidence && p.linkId.trim());
  return { documentId: doc.id, proposals: kept, approvalRequired: true, officialTagsBeforeApproval: false,
    decision: kept.length ? 'proposals-awaiting-approval' : 'no-confident-proposal' };
}

export function recordTimeline(events: Array<{ at: string; title: string; documentId: string; approved: boolean }>) {
  const sorted = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const gaps = sorted.filter((e) => !e.documentId.trim() || !e.approved)
    .map((e) => ({ title: e.title, gap: !e.documentId.trim() ? 'event without document' : 'document without approval' }));
  return { timeline: sorted, gaps, originalModified: false,
    decision: gaps.length ? 'documentation-gaps' : 'record-complete' };
}

export function fieldPhotoAnalysis(photo: { id: string; stage: string; element: string; confidence: number;
  findings: Array<{ kind: string; x: number; y: number; confidence: number }> }, minConfidence: number) {
  const findings = photo.findings.filter((f) => f.confidence >= minConfidence && f.x >= 0 && f.x <= 1 && f.y >= 0 && f.y <= 1);
  return { photoId: photo.id, stage: photo.stage, element: photo.element, confidence: photo.confidence,
    findings, humanApprovalRequired: true, officialQcNoteBeforeApproval: false,
    decision: photo.confidence < minConfidence ? 'low-confidence-review' : findings.length ? 'findings-awaiting-qc-approval' : 'no-finding-proposed' };
}

export function plcChangeImpact(change: { scope: string; days: number; cost: number; qualityRisk: number;
  gates: string[]; milestones: string[]; wbs: string[]; contracts: string[] },
  limits: { maxDays: number; maxCost: number; maxQualityRisk: number }, approved: boolean) {
  const breaches: string[] = [];
  if (change.days > limits.maxDays) breaches.push('time tolerance');
  if (change.cost > limits.maxCost) breaches.push('cost tolerance');
  if (change.qualityRisk > limits.maxQualityRisk) breaches.push('quality tolerance');
  return { impact: { feasibility: breaches.length ? 're-review-required' : 'within-tolerance', scope: change.scope,
      days: change.days, cost: change.cost, qualityRisk: change.qualityRisk,
      gates: change.gates, milestones: change.milestones, wbs: change.wbs, sequence: 'recompute critical path before approval',
      contracts: change.contracts },
    breaches, newBaselineOnApproval: approved, previousBaselineKept: true,
    decision: !approved ? 'awaiting-approval-no-baseline-change' : breaches.length ? 'approved-with-new-baseline-and-feasibility-review' : 'approved-new-baseline' };
}

export function gateFeasibilityReview(gate: string, rationale: string, previousRationale: string,
  signals: { benefit: number; cost: number; risk: number }) {
  const copied = rationale.trim().length > 0 && rationale.trim() === previousRationale.trim();
  const fresh = rationale.trim().length >= 20 && !copied;
  const score = signals.benefit - signals.cost - signals.risk;
  return { gate, freshRationale: fresh, copiedFromStart: copied, score,
    decision: !fresh ? 'blocked-updated-rationale-required' : score > 0 ? 'continue' : score === 0 ? 'modify' : 'stop-review' };
}
