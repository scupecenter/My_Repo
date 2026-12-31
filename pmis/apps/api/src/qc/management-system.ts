// FEAT-21: management system rules. Pure mirrors of the SQL doors:
// an auditor cannot audit their own unit, a finding closes only after an
// effectiveness check, and the review pack is one generated document.

export interface AuditProgramme {
  id: string; leadAuditorId: string; leadUnit: string; auditeeUnit: string;
}

export function auditorIndependent(p: AuditProgramme): boolean {
  return p.leadUnit.trim().toLowerCase() !== p.auditeeUnit.trim().toLowerCase();
}

export interface Finding {
  id: string; grade: 'major' | 'minor' | 'observation' | 'opportunity';
  state: 'open' | 'action' | 'effectiveness' | 'closed';
  effectivenessResult: 'pass' | 'fail' | null;
  dueAt: string | null; clauseRef: string;
}

export function canCloseFinding(f: Finding): boolean {
  return f.state === 'effectiveness' && f.effectivenessResult === 'pass';
}

export function repeatFindings(findings: Finding[]): number {
  const seen = new Map<string, number>();
  for (const f of findings) seen.set(f.clauseRef, (seen.get(f.clauseRef) ?? 0) + 1);
  return [...seen.values()].filter((n) => n > 1).length;
}

export function imsKpi(input: {
  programmes: Array<{ state: string; plannedAt: string | null }>;
  findings: Finding[]; today: string;
}): { auditsOnPlan: number; findingsOverdue: number; repeatFindings: number } {
  return {
    auditsOnPlan: input.programmes.filter(
      (p) => p.state === 'done' || (p.plannedAt !== null && p.plannedAt >= input.today)).length,
    findingsOverdue: input.findings.filter(
      (f) => f.state !== 'closed' && f.dueAt !== null && f.dueAt < input.today).length,
    repeatFindings: repeatFindings(input.findings),
  };
}

export function nextObligationCheck(lastChecked: string, intervalDays: number): string {
  const d = new Date(`${lastChecked}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + intervalDays);
  return d.toISOString().slice(0, 10);
}
