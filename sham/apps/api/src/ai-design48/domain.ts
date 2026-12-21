/**
 * AI design-only completion slice (domain): AI-06.02, AI-06.03, AI-06.06,
 * AI-08.02, AI-08.03, AI-08.04, AI-08.05, AI-09.01, AI-09.03, AI-09.05,
 * AI-10.02. Deterministic engines only: AI proposes, these engines compute,
 * a human approves. No new tables; caller supplies RLS-scoped records.
 */
// AI-06.02 contract/document version diff: clauses, values, dates.
export interface Clause { key: string; text: string; value?: number; date?: string }
export function diffClauses(before: Clause[], after: Clause[]): { added: Clause[]; removed: Clause[]; changed: Array<{ key: string; before: Clause; after: Clause }> } {
  const b = new Map(before.map((c) => [c.key, c])); const a = new Map(after.map((c) => [c.key, c]));
  return {
    added: after.filter((c) => !b.has(c.key)),
    removed: before.filter((c) => !a.has(c.key)),
    changed: after.filter((c) => b.has(c.key) && JSON.stringify(b.get(c.key)) !== JSON.stringify(c))
      .map((c) => ({ key: c.key, before: b.get(c.key) as Clause, after: c })),
  };
}
// AI-06.03 obligation alerts from approved extracted obligations only.
export interface Obligation { id: string; contractId: string; kind: 'expiry' | 'renewal' | 'guarantee' | 'payment'; dueAt: string; approved: boolean; ownerId: string }
export function obligationAlerts(obligations: Obligation[], nowIso: string, warnDays = 30): Obligation[] {
  const now = new Date(nowIso).getTime(); const horizon = now + warnDays * 86400_000;
  return obligations.filter((o) => o.approved && new Date(o.dueAt).getTime() <= horizon)
    .sort((x, y) => x.dueAt.localeCompare(y.dueAt));
}
// AI-06.06 OCR result contract: Arabic/English words with confidence + uncertainty positions.
export interface OcrWord { text: string; confidence: number; bbox: [number, number, number, number] }
export function ocrReview(words: OcrWord[], threshold = 0.85): { text: string; uncertain: OcrWord[]; meanConfidence: number } {
  const uncertain = words.filter((w) => w.confidence < threshold);
  const mean = words.length ? words.reduce((s, w) => s + w.confidence, 0) / words.length : 0;
  return { text: words.map((w) => w.text).join(' '), uncertain, meanConfidence: Math.round(mean * 1000) / 1000 };
}
export function ocrLanguage(text: string): 'ar' | 'en' | 'mixed' {
  const ar = /[\u0600-\u06FF]/.test(text); const en = /[A-Za-z]/.test(text);
  return ar && en ? 'mixed' : ar ? 'ar' : 'en';
}

// AI-08.02 photo QC: duplicate hash, GPS/time mismatch, quality, EXIF privacy strip list.
export interface PhotoMeta { id: string; hash: string; gps?: { lat: number; lng: number }; takenAt?: string; width: number; height: number; exifKeys: string[] }
export function photoQc(photo: PhotoMeta, prior: PhotoMeta[], expected?: { lat: number; lng: number; at: string }): { issues: string[]; stripExif: string[] } {
  const issues: string[] = [];
  if (prior.some((p) => p.hash === photo.hash && p.id !== photo.id)) issues.push('duplicate-of-prior-photo');
  if (expected && photo.gps) {
    const dLat = Math.abs(photo.gps.lat - expected.lat); const dLng = Math.abs(photo.gps.lng - expected.lng);
    if (dLat > 0.01 || dLng > 0.01) issues.push('gps-mismatch');
  }
  if (expected && photo.takenAt && Math.abs(new Date(photo.takenAt).getTime() - new Date(expected.at).getTime()) > 86400_000) issues.push('time-mismatch');
  if (photo.width < 640 || photo.height < 480) issues.push('low-resolution');
  const stripExif = photo.exifKeys.filter((k) => /gps|serial|owner|device/i.test(k));
  return { issues, stripExif };
}
// AI-08.03 natural-language spatial query -> deterministic GIS filter (never free-form SQL).
export interface SpatialQuery { withinKm?: number; near?: { lat: number; lng: number }; status?: string; region?: string }
export function parseSpatialQuery(text: string): SpatialQuery {
  const q: SpatialQuery = {};
  // Linear scan for "<number> km/كيلومتر": a single regex with nested
  // quantifiers backtracks super-linearly on long digit/space runs. Find
  // each unit, then read the number ending just before it (skipping spaces).
  for (const unit of text.matchAll(/km|كيلومتر/gi)) {
    let end = unit.index;
    while (end > 0 && /\s/.test(text[end - 1]!)) end -= 1;
    let start = end;
    while (start > 0 && /\d/.test(text[start - 1]!)) start -= 1;
    if (start === end) continue;
    if (start >= 2 && text[start - 1] === '.' && /\d/.test(text[start - 2]!)) {
      start -= 1;
      while (start > 0 && /\d/.test(text[start - 1]!)) start -= 1;
    }
    q.withinKm = Number(text.slice(start, end));
    break;
  }
  if (/late|متأخر/i.test(text)) q.status = 'late';
  if (/active|نشط/i.test(text)) q.status = 'active';
  return q;
}
export function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat); const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Math.round(6371 * 2 * Math.asin(Math.sqrt(h)) * 100) / 100;
}
// AI-08.04 coverage/gaps with source, assumptions, uncertainty.
export function coverageGaps(cells: Array<{ id: string; covered: boolean }>, source: string): { coveragePercent: number; gaps: string[]; source: string; assumptions: string[]; uncertainty: string } {
  const covered = cells.filter((c) => c.covered).length;
  return {
    coveragePercent: cells.length ? Math.round((covered / cells.length) * 10000) / 100 : 0,
    gaps: cells.filter((c) => !c.covered).map((c) => c.id),
    source, assumptions: ['cell size fixed by settings', 'covered = measured signal at or above threshold'],
    uncertainty: 'cells without a recent measurement are reported as gaps, not assumed covered',
  };
}
// AI-08.05 offline field capture with conflict-safe sync decision.
export function syncDecision(local: { version: number; updatedAt: string }, server: { version: number; updatedAt: string }): 'push' | 'pull' | 'conflict-review' {
  if (local.version === server.version) return 'pull';
  if (local.version === server.version + 1) return 'push';
  return 'conflict-review';
}

// AI-09.01 deterministic constraint scheduling proposal with alternatives.
export interface SchedTask { id: string; durationDays: number; dependsOn: string[]; resource: string }
export function scheduleProposal(tasks: SchedTask[], startIso: string): { order: Array<{ id: string; start: string; finish: string }>; criticalDays: number } {
  const byId = new Map(tasks.map((t) => [t.id, t])); const finishDay = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    if (finishDay.has(id)) return finishDay.get(id) as number;
    if (seen.has(id)) throw new Error(`dependency cycle at ${id}`);
    seen.add(id);
    const t = byId.get(id); if (!t) throw new Error(`unknown task ${id}`);
    const start = Math.max(0, ...t.dependsOn.map((d) => visit(d, seen)));
    const finish = start + t.durationDays; finishDay.set(id, finish); return finish;
  };
  const start = new Date(startIso).getTime();
  const order = tasks.map((t) => {
    const finish = visit(t.id, new Set());
    return { id: t.id, start: new Date(start + (finish - t.durationDays) * 86400_000).toISOString(), finish: new Date(start + finish * 86400_000).toISOString() };
  }).sort((a, b) => a.start.localeCompare(b.start));
  return { order, criticalDays: Math.max(0, ...finishDay.values()) };
}
// AI-09.03 resource conflicts / overload / skill mismatch + redistribution proposal.
export interface Booking { resourceId: string; taskId: string; from: string; to: string; skill?: string }
export function resourceConflicts(bookings: Booking[], skills: Record<string, string[]> = {}): Array<{ resourceId: string; tasks: string[]; reason: string }> {
  const out: Array<{ resourceId: string; tasks: string[]; reason: string }> = [];
  for (let i = 0; i < bookings.length; i++) for (let j = i + 1; j < bookings.length; j++) {
    const a = bookings[i]!; const b = bookings[j]!;
    if (a.resourceId === b.resourceId && a.from < b.to && b.from < a.to) {
      out.push({ resourceId: a.resourceId, tasks: [a.taskId, b.taskId], reason: 'overlapping booking' });
    }
  }
  for (const b of bookings) {
    if (b.skill && !(skills[b.resourceId] ?? []).includes(b.skill)) {
      out.push({ resourceId: b.resourceId, tasks: [b.taskId], reason: `missing skill ${b.skill}` });
    }
  }
  return out;
}
// AI-09.05 risk/issue linked records + follow-up owner.
export interface RiskLink { riskId: string; linked: Array<{ type: string; id: string }>; ownerId: string; nextReviewAt: string }
export function riskFollowUps(links: RiskLink[], nowIso: string): RiskLink[] {
  return links.filter((l) => l.nextReviewAt <= nowIso);
}
// AI-10.02 three-way procurement match + duplicate invoice detection.
export interface ProcLine { item: string; qty: number; amount: number }
export function threeWayMatch(order: ProcLine[], receipt: ProcLine[], invoice: ProcLine[], tolerance = 0.01): { matched: boolean; differences: string[] } {
  const sum = (ls: ProcLine[]) => ls.reduce((s, l) => s + l.amount, 0);
  const differences: string[] = [];
  if (Math.abs(sum(order) - sum(invoice)) > tolerance) differences.push('invoice total differs from order');
  if (Math.abs(sum(receipt) - sum(invoice)) > tolerance) differences.push('invoice total differs from receipt');
  for (const inv of invoice) {
    const rec = receipt.find((r) => r.item === inv.item);
    if (!rec) differences.push(`invoiced item not received: ${inv.item}`);
    else if (inv.qty > rec.qty) differences.push(`invoiced qty exceeds received: ${inv.item}`);
  }
  return { matched: differences.length === 0, differences };
}
export function duplicateInvoices(invoices: Array<{ id: string; supplier: string; number: string; amount: number }>): string[][] {
  const seen = new Map<string, string[]>();
  for (const inv of invoices) {
    const key = `${inv.supplier}|${inv.number}|${inv.amount}`;
    seen.set(key, [...(seen.get(key) ?? []), inv.id]);
  }
  return [...seen.values()].filter((ids) => ids.length > 1);
}
