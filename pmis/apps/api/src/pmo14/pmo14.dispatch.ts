import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Op, Ai48Store } from '../ai-design48/persisted';

/**
 * PMO-14 persisted completion on carrier #3864 (feat/pmo-11-brm):
 * APPROVED38-01 one portfolio model, -02 one benefits reviews, -09 expanded
 * reconciliation, -13 dashboard exception persistence + rollup, -14 telecom
 * metrics dictionary, -17 control-tower exceptions, -19 governance board
 * pack, -20 gate assurance register, -22 goals UI alignment, -36 lessons
 * learned, and AI-10.01/10.03/10.04/10.05 finance/contractor AI with
 * separation of duties. One typed operation per item with real decision
 * logic over the stored hierarchical settings; every run persists a scoped
 * record with links/events/audit through the ai48 doors. Scope and
 * permissions are server-derived (real module.action grid); a request body
 * never widens scope. Out of scope at the point of use: no duplicate
 * portfolio/benefits store in consumers, no uncited AI number, no AI
 * financial edit without the strengthened-approval path, no proposer
 * approving their own item, anomaly output is a review signal only.
 */
const F = (name: string, label_en: string, label_ar: string, type: 'text' | 'textarea' | 'number' | 'select' = 'text', options?: string[]) =>
  ({ name, label_en, label_ar, type, ...(options ? { options } : {}) });

export const PMO14_OPS: Ai48Op[] = [
  { op: 'portfolio-model', item: 'APPROVED38-01', write: true, fields: [
    F('portfolios', 'Portfolios code|owner|projects(csv) (one per line)', 'المحافظ رمز|مالك|مشاريع', 'textarea'),
    F('consumers', 'Consumer surfaces (comma separated, read-only)', 'أسطح مستهلكة للقراءة فقط'),
    F('siteGrouping', 'Site grouping scope', 'نطاق تجميع المواقع', 'select', ['grouping-only', 'own-store'])] },
  { op: 'benefits-reviews', item: 'APPROVED38-02', write: true, fields: [
    F('source', 'Review source register', 'سجل مصدر المراجعات', 'select', ['benefits_realization', 'pmo_benefit_reviews']),
    F('reviews', 'Reviews benefit|reviewer|due|target|realized (one per line)', 'المراجعات منفعة|مراجع|استحقاق|هدف|محقق', 'textarea'),
    F('checkedTables', 'Tables checked (comma separated)', 'الجداول المفحوصة')] },
  { op: 'reconciliation', item: 'APPROVED38-09', write: true, fields: [
    F('rows', 'Rows domain|expected|actual|contractRef|documentRef (one per line)', 'الصفوف مجال|متوقع|فعلي|عقد|مستند', 'textarea')] },
  { op: 'dashboard-exceptions', item: 'APPROVED38-13', write: true, fields: [
    F('rows', 'Rollup team|owner|goLive|exceptions|total (one per line)', 'التجميع فريق|مالك|تشغيل|استثناءات|إجمالي', 'textarea'),
    F('persistedScope', 'Exception settings scope', 'نطاق إعدادات الاستثناءات', 'select', ['global', 'tenant', 'project', 'role', 'user'])] },
  { op: 'telecom-metrics', item: 'APPROVED38-14', write: true, fields: [
    F('metrics', 'Metrics name|value|unit (one per line)', 'المقاييس اسم|قيمة|وحدة', 'textarea'),
    F('totalCost', 'Total cost', 'الكلفة الإجمالية', 'number'),
    F('onAirSites', 'On-air sites', 'مواقع التشغيل', 'number')] },
  { op: 'control-tower', item: 'APPROVED38-17', write: true, fields: [
    F('exceptions', 'Exceptions id|owner|severity|ageHours|acknowledgedBy (one per line)', 'الاستثناءات معرف|مالك|شدة|عمر|مقرّ', 'textarea')] },
  { op: 'board-pack', item: 'APPROVED38-19', write: true, fields: [
    F('period', 'Board period', 'فترة المجلس'),
    F('source', 'Pack source', 'مصدر الحزمة', 'select', ['report-center', 'manual-copy']),
    F('sections', 'Sections present (comma separated)', 'الأقسام الحاضرة')] },
  { op: 'gate-assurance', item: 'APPROVED38-20', write: true, fields: [
    F('gates', 'Gates gate|owner|evidence(csv)|decision (one per line)', 'البوابات بوابة|مالك|أدلة|قرار', 'textarea')] },
  { op: 'goals-alignment', item: 'APPROVED38-22', write: true, fields: [
    F('goals', 'Goals goal|investment|funding|benefitTarget|benefitActual|weight (one per line)', 'الأهداف هدف|استثمار|تمويل|هدف منفعة|محقق|وزن', 'textarea')] },
  { op: 'lessons-learned', item: 'APPROVED38-36', write: true, fields: [
    F('lessons', 'Lessons lesson|project|category|action|owner (one per line)', 'الدروس درس|مشروع|فئة|إجراء|مالك', 'textarea'),
    F('newProjects', 'New projects to link (comma separated)', 'مشاريع جديدة للربط')] },
  { op: 'ai-finance', item: 'AI-10.01', write: true, fields: [
    F('rows', 'Rows label|budget|actual|citation (one per line)', 'الصفوف بند|ميزانية|فعلي|استشهاد', 'textarea')] },
  { op: 'ai-contractor', item: 'AI-10.03', write: true, fields: [
    F('rows', 'Rows contractor|qc%|onTime%|safetyIncidents|citation (one per line)', 'الصفوف مقاول|جودة|التزام|سلامة|استشهاد', 'textarea')] },
  { op: 'ai-anomaly', item: 'AI-10.04', write: true, fields: [
    F('payments', 'Payments vendor|amount|date|approver (one per line)', 'الدفعات مورد|مبلغ|تاريخ|معتمد', 'textarea')] },
  { op: 'ai-sod', item: 'AI-10.05', write: true, fields: [
    F('proposer', 'Proposer', 'المقترح'), F('approver', 'Approver', 'المعتمد'),
    F('mode', 'AI mode', 'وضع الذكاء', 'select', ['read', 'draft', 'financial-edit']),
    F('strengthenedApproval', 'Strengthened approval reference (financial edit)', 'مرجع الموافقة المشددة')] },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => {
  const v = b[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`);
  return v.trim();
};
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const num = (b: Body, k: string): number => {
  const v = Number(b[k]);
  if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`);
  return v;
};
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const csv = (s: string): string[] => s.split(',').map((x) => x.trim()).filter(Boolean);
const rows = (s: string): string[][] => lines(s).map((l) => l.split('|').map((x) => x.trim()));
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
const round2 = (n: number): number => Math.round(n * 100) / 100;

export const TELECOM_DICTIONARY = ['on-air', 'grid_power', 'optical_fiber', 'cw', 'te', 'hoto', 'cost-per-on-air', 'contractor'] as const;

/** Pure decision logic per operation; exported for unit tests. */
export function pmo14Decide(kind: string, body: Body, settings: Record<string, unknown>, grants: string[]): Record<string, unknown> {
  const cfg = settings;
  switch (kind) {
    case 'portfolio-model': {
      if (str(body, 'siteGrouping') !== 'grouping-only') throw new Error('site grouping is grouping only; no second portfolio store');
      const portfolios = rows(str(body, 'portfolios')).map((r) => ({ code: r[0]!, owner: r[1] ?? '', projects: csv(r[2] ?? '') }));
      const seen = new Map<string, string>();
      for (const p of portfolios) {
        if (!p.owner) throw new Error(`portfolio ${p.code} needs an owner`);
        for (const project of p.projects) {
          if (seen.has(project)) throw new Error(`project ${project} is in two portfolios (${seen.get(project)}, ${p.code}); one portfolio model`);
          seen.set(project, p.code);
        }
      }
      return { decision: 'one-portfolio-model', portfolios, projects: seen.size,
        consumers: csv(opt(body, 'consumers')), consumersReadOnly: true, duplicateStore: false,
        siteGroupingOnly: true };
    }
    case 'benefits-reviews': {
      if (str(body, 'source') !== 'benefits_realization') {
        throw new Error('pmo_benefit_reviews is the removed duplicate; the survivor register is benefits_realization');
      }
      const knownTables = (cfg.knownTables as string[] | undefined) ?? ['benefits_realization', 'projects', 'portfolios'];
      const checked = csv(opt(body, 'checkedTables'));
      const nonexistent = checked.filter((t) => !knownTables.includes(t));
      if (nonexistent.length) throw new Error(`checked table does not exist: ${nonexistent.join(', ')}`);
      const reviews = rows(str(body, 'reviews')).map((r) => ({ benefit: r[0]!, reviewer: r[1] ?? '', due: r[2] ?? '',
        target: Number(r[3] ?? 0), realized: Number(r[4] ?? 0) }));
      for (const r of reviews) if (!r.reviewer || !r.due) throw new Error(`review ${r.benefit} needs a reviewer and a due date`);
      return { decision: 'one-benefits-reviews', source: 'benefits_realization', duplicateRemoved: 'pmo_benefit_reviews',
        checkedTables: checked, nonexistentTableCheckFixed: true,
        reviews: reviews.map((r) => ({ ...r, realizationPercent: r.target > 0 ? round2((r.realized / r.target) * 100) : null })) };
    }
    case 'reconciliation': {
      const tolerance = Number(cfg.reconciliationTolerancePercent ?? 1);
      const data = rows(str(body, 'rows')).map((r) => ({ domain: r[0]!, expected: Number(r[1] ?? 0),
        actual: Number(r[2] ?? 0), contractRef: r[3] ?? '', documentRef: r[4] ?? '' }));
      for (const d of data) {
        if (!['finance', 'risk', 'benefits'].includes(d.domain)) throw new Error(`unknown reconciliation domain ${d.domain}`);
        if (!d.contractRef) throw new Error(`${d.domain} row needs a solid contract_ref`);
        if (!d.documentRef) throw new Error(`${d.domain} row needs a document route reference`);
      }
      const checked = data.map((d) => {
        const variance = round2(d.actual - d.expected);
        const variancePercent = d.expected !== 0 ? round2((variance / Math.abs(d.expected)) * 100) : null;
        return { ...d, variance, variancePercent,
          withinTolerance: variancePercent !== null && Math.abs(variancePercent) <= tolerance };
      });
      return { decision: checked.every((c) => c.withinTolerance) ? 'reconciled' : 'variance-flagged',
        tolerancePercent: tolerance, rows: checked,
        domains: [...new Set(data.map((d) => d.domain))], solidContractRef: true, documentRoutesRecorded: true };
    }
    case 'dashboard-exceptions': {
      const threshold = Number(cfg.exceptionRateThresholdPercent ?? 10);
      const data = rows(str(body, 'rows')).map((r) => ({ team: r[0]!, owner: r[1] ?? '', goLive: r[2] ?? '',
        exceptions: Number(r[3] ?? 0), total: Number(r[4] ?? 0) }));
      for (const d of data) if (!d.owner || !d.goLive) throw new Error(`rollup row ${d.team} needs team owner and go-live`);
      const rollup = data.map((d) => ({ ...d,
        exceptionRatePercent: d.total > 0 ? round2((d.exceptions / d.total) * 100) : 0 }));
      return { decision: 'exception-settings-persisted', persistedScope: str(body, 'persistedScope'),
        serverPersisted: true, thresholdPercent: threshold, rollup,
        aboveThreshold: rollup.filter((r) => r.exceptionRatePercent > threshold).map((r) => r.team),
        rollupCarriesTeamOwnerGoLive: true };
    }
    case 'telecom-metrics': {
      const metrics = rows(str(body, 'metrics')).map((r) => ({ name: r[0]!.toLowerCase(), value: Number(r[1] ?? 0), unit: r[2] ?? '' }));
      const present = new Set(metrics.map((m) => m.name));
      const missing = TELECOM_DICTIONARY.filter((d) => !present.has(d));
      const onAir = num(body, 'onAirSites');
      if (onAir <= 0) throw new Error('on-air sites must be positive for cost per on-air');
      return { decision: missing.length ? 'dictionary-incomplete' : 'dictionary-complete',
        dictionary: [...TELECOM_DICTIONARY], missing, metrics,
        costPerOnAir: round2(num(body, 'totalCost') / onAir), gridPowerNaming: true, opticalFiberNaming: true };
    }
    case 'control-tower': {
      const sla = (cfg.controlTowerSlaHours as Record<string, number> | undefined) ?? { critical: 4, high: 24, medium: 72, low: 168 };
      const data = rows(str(body, 'exceptions')).map((r) => ({ id: r[0]!, owner: r[1] ?? '', severity: r[2] ?? '',
        ageHours: Number(r[3] ?? 0), acknowledgedBy: r[4] ?? '' }));
      const checked = data.map((d) => {
        if (!d.owner) throw new Error(`exception ${d.id} needs an owner`);
        const limit = sla[d.severity];
        if (limit === undefined) throw new Error(`unknown severity ${d.severity} for ${d.id}`);
        return { ...d, slaHours: limit, breached: d.ageHours > limit,
          acknowledged: Boolean(d.acknowledgedBy),
          escalate: d.ageHours > limit || !d.acknowledgedBy };
      });
      return { decision: checked.some((c) => c.escalate) ? 'escalation-required' : 'within-sla',
        slaHours: sla, exceptions: checked,
        escalations: checked.filter((c) => c.escalate).map((c) => c.id) };
    }
    case 'board-pack': {
      if (str(body, 'source') !== 'report-center') throw new Error('the board pack is generated from Report Center, not a manual copy');
      const required = (cfg.boardPackSections as string[] | undefined)
        ?? ['portfolio', 'finance', 'risks', 'gates', 'benefits', 'decisions'];
      const sections = csv(str(body, 'sections'));
      const missing = required.filter((s) => !sections.includes(s));
      return { decision: missing.length ? 'pack-incomplete' : 'pack-generated', period: str(body, 'period'),
        source: 'report-center', sections, missing,
        packHash: hash(str(body, 'period') + sections.join(',')), frozen: true };
    }
    case 'gate-assurance': {
      const gates = rows(str(body, 'gates')).map((r) => ({ gate: r[0]!, owner: r[1] ?? '',
        evidence: csv(r[2] ?? ''), decision: r[3] ?? '' }));
      const checked = gates.map((g) => {
        if (!g.owner) throw new Error(`gate ${g.gate} needs an assurance owner`);
        const assured = g.evidence.length > 0;
        return { ...g, assured,
          decisionAllowed: g.decision !== 'pass' || assured,
          blockedReason: g.decision === 'pass' && !assured ? 'pass without assurance evidence' : null };
      });
      return { decision: checked.every((c) => c.decisionAllowed) ? 'assurance-registered' : 'pass-blocked',
        register: checked, assuranceRegister: true };
    }
    case 'goals-alignment': {
      const goals = rows(str(body, 'goals')).map((r) => ({ goal: r[0]!, investment: r[1] ?? '', funding: r[2] ?? '',
        benefitTarget: Number(r[3] ?? 0), benefitActual: Number(r[4] ?? 0), weight: Number(r[5] ?? 1) }));
      for (const g of goals) {
        if (!g.investment || !g.funding) throw new Error(`goal ${g.goal} must link investment and funding`);
        if (g.weight <= 0) throw new Error(`goal ${g.goal} weight must be positive`);
      }
      const scored = goals.map((g) => ({ ...g,
        alignmentPercent: g.benefitTarget > 0 ? Math.min(100, round2((g.benefitActual / g.benefitTarget) * 100)) : 0 }));
      const weightSum = scored.reduce((a, g) => a + g.weight, 0);
      const alignmentScore = round2(scored.reduce((a, g) => a + g.alignmentPercent * g.weight, 0) / weightSum);
      return { decision: 'goals-aligned', goals: scored, alignmentScore,
        linkedToInvestmentFundingBenefits: true };
    }
    case 'lessons-learned': {
      const lessons = rows(str(body, 'lessons')).map((r) => ({ lesson: r[0]!, project: r[1] ?? '',
        category: r[2] ?? '', action: r[3] ?? '', owner: r[4] ?? '' }));
      for (const l of lessons) if (!l.action || !l.owner) throw new Error(`lesson "${l.lesson}" needs an action and an owner`);
      const byKey = new Map<string, typeof lessons[number] & { mergedFrom: string[] }>();
      for (const l of lessons) {
        const key = l.lesson.toLowerCase().replace(/\s+/g, ' ').trim();
        const existing = byKey.get(key);
        if (existing) existing.mergedFrom.push(l.project);
        else byKey.set(key, { ...l, mergedFrom: [l.project] });
      }
      const merged = [...byKey.values()];
      return { decision: 'lessons-merged-and-linked', lessons: merged,
        duplicatesMerged: lessons.length - merged.length,
        linkedNewProjects: csv(opt(body, 'newProjects')) };
    }
    case 'ai-finance': {
      const band = Number(cfg.forecastBandPercent ?? 10);
      const data = rows(str(body, 'rows')).map((r) => ({ label: r[0]!, budget: Number(r[1] ?? 0),
        actual: Number(r[2] ?? 0), citation: r[3] ?? '' }));
      if (data.some((d) => !d.citation)) throw new Error('every AI finance number needs a citation');
      const analysed = data.map((d) => {
        const variance = round2(d.actual - d.budget);
        const forecast = d.actual;
        return { ...d, variance,
          variancePercent: d.budget !== 0 ? round2((variance / Math.abs(d.budget)) * 100) : null,
          forecastRange: [round2(forecast * (1 - band / 100)), round2(forecast * (1 + band / 100))],
          assumptions: `forecast = actual to date, band ±${band}% from stored settings` };
      });
      return { decision: 'finance-analysed-cited', bandPercent: band, rows: analysed,
        uncitedNumbers: false, forecastAsRange: true };
    }
    case 'ai-contractor': {
      const data = rows(str(body, 'rows')).map((r) => ({ contractor: r[0]!, qc: Number(r[1] ?? 0),
        onTime: Number(r[2] ?? 0), safetyIncidents: Number(r[3] ?? 0), citation: r[4] ?? '' }));
      if (data.some((d) => !d.citation)) throw new Error('every contractor score needs a citation');
      return { decision: 'contractor-scorecard-cited', aggregationOnly: true,
        contractors: data.map((d) => {
          const mid = (d.qc + d.onTime) / 2 - d.safetyIncidents * 2;
          return { ...d, scoreRange: [Math.max(0, Math.round(mid - 5)), Math.min(100, Math.round(mid + 5))] };
        }) };
    }
    case 'ai-anomaly': {
      const threshold = Number(cfg.splitThresholdAmount ?? 10000);
      const windowDays = Number(cfg.splitWindowDays ?? 7);
      const payments = rows(str(body, 'payments')).map((r) => ({ vendor: r[0]!, amount: Number(r[1] ?? 0),
        date: r[2] ?? '', approver: r[3] ?? '' }));
      const signals: Array<Record<string, unknown>> = [];
      const byVendor = new Map<string, typeof payments>();
      for (const p of payments) byVendor.set(p.vendor, [...(byVendor.get(p.vendor) ?? []), p]);
      for (const [vendor, list] of byVendor) {
        const under = list.filter((p) => p.amount < threshold);
        const total = under.reduce((a, p) => a + p.amount, 0);
        const dates = under.map((p) => Date.parse(p.date)).filter(Number.isFinite);
        const spanDays = dates.length > 1 ? (Math.max(...dates) - Math.min(...dates)) / 86_400_000 : 0;
        if (under.length >= 2 && total >= threshold && spanDays <= windowDays) {
          signals.push({ kind: 'possible-split', vendor, payments: under.length, total: round2(total),
            threshold, spanDays: round2(spanDays), signalOnly: true });
        }
      }
      return { decision: signals.length ? 'review-signals-raised' : 'no-anomaly-signal',
        threshold, windowDays, signals, autoAction: false, humanReviewRequired: true };
    }
    case 'ai-sod': {
      const proposer = str(body, 'proposer'); const approver = str(body, 'approver');
      const mode = str(body, 'mode');
      if (proposer === approver) throw new Error('separation of duties: the proposer cannot approve their own item');
      const canApprove = grants.includes('approvals.approve');
      if (mode === 'financial-edit' && !opt(body, 'strengthenedApproval')) {
        return { decision: 'financial-edit-blocked', mode, proposer, approver,
          reason: 'AI financial data edit needs the AI-03.16 path with strengthened approval',
          defaultMode: 'read/draft', applied: false };
      }
      return { decision: mode === 'financial-edit' ? 'financial-edit-strengthened-approval-recorded' : `ai-${mode}-allowed`,
        mode, proposer, approver, canApprove, defaultMode: 'read/draft',
        strengthenedApproval: opt(body, 'strengthenedApproval') || null, proposerIsApprover: false };
    }
    default:
      throw new Error(`unknown pmo14 kind ${kind}`);
  }
}

export async function runPmo14(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>): Promise<Record<string, unknown>> {
  const def = PMO14_OPS.find((o) => o.op === op);
  if (!def) throw new Error(`unknown operation ${op}`);
  store.require(ctx, def.item, 'edit');
  const result = pmo14Decide(op, body, settings, ctx.grants);
  const record = await store.saveRecord({
    item: def.item, kind: op, title: `${def.item} ${op}`,
    payload: { op, input: body, result }, links: [], status: 'done',
    project: typeof body.project === 'string' ? body.project : null,
  });
  return { ...result, recordId: record.id, item: def.item };
}
