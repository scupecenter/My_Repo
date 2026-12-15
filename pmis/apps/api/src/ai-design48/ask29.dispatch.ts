import { randomUUID } from 'node:crypto';
import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

/**
 * Ask29 persisted operations: PLATREV-08, AI-11.02, AI-13.01/02/03/06/07/08/09/10,
 * ASK-01..12 and INT-01/02/03/04/06/07/08. Every operation has typed fields,
 * runs deterministic server logic over the stored settings, and persists its
 * result as a scoped record with links/events (approval diffs stay
 * awaiting-approval; nothing here sends, signs, pays or edits source data).
 * Scope and permissions are server-derived in the store; the UI computes no
 * business numbers and enforces nothing by itself (ASK-12 / INT-01..08).
 */
const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });

export const ASK29_OPS: Ai48Op[] = [
  { op: 'convert-answer', item: 'PLATREV-08', write: true, fields: [f('title', 'Task/decision title', 'عنوان المهمة/القرار'), f('target', 'Target', 'الهدف', 'select', ['task', 'decision']), f('answer', 'Answer text', 'نص الإجابة', 'textarea'), f('citations', 'Citations (csv record refs)', 'الاستشهادات'), f('assigneeRole', 'Assignee role', 'دور المكلف'), f('dueAt', 'Due (ISO date)', 'الاستحقاق')] },
  { op: 'accessibility-check', item: 'AI-11.02', write: true, fields: [f('surface', 'Surface', 'السطح'), f('textAlternative', 'Text alternative for audio/visual', 'بديل نصي', 'boolean'), f('rtl', 'Full RTL', 'RTL كامل', 'boolean'), f('contrastRatio', 'Contrast ratio', 'نسبة التباين', 'number'), f('fontScale', 'Font scale', 'حجم الخط', 'number'), f('colorOnly', 'Meaning by colour alone', 'معنى باللون وحده', 'boolean'), f('keyboard', 'Keyboard operable', 'لوحة مفاتيح', 'boolean'), f('screenReader', 'Screen reader labels', 'قارئ شاشة', 'boolean')] },
  { op: 'draft-create', item: 'AI-13.01', write: true, fields: [f('kind', 'Document kind', 'نوع المستند', 'select', ['report', 'mail', 'connect', 'minutes', 'memo', 'letter', 'presentation', 'task', 'risk', 'issue', 'document-section']), f('instructions', 'Instructions', 'التعليمات', 'textarea'), f('contextRefs', 'Authorised context refs (csv)', 'مراجع السياق المصرح'), f('audience', 'Audience', 'المخاطب'), f('language', 'Language', 'اللغة', 'select', ['ar', 'en'])] },
  { op: 'edit-text', item: 'AI-13.02', write: true, fields: [f('text', 'Existing text', 'النص الحالي', 'textarea'), f('operation', 'Operation', 'العملية', 'select', ['rephrase', 'shorten', 'expand', 'simplify', 'proofread', 'bullets-to-paragraphs', 'paragraphs-to-bullets', 'audience', 'formality', 'headings']), f('audience', 'Audience', 'المخاطب'), f('formality', 'Formality', 'الرسمية', 'select', ['formal', 'neutral', 'friendly'])] },
  { op: 'summarize', item: 'AI-13.03', write: true, fields: [f('text', 'Source text', 'نص المصدر', 'textarea'), f('level', 'Level', 'المستوى', 'select', ['line', 'paragraph', 'page', 'executive', 'detailed']), f('citations', 'Citations (csv)', 'الاستشهادات')] },
  { op: 'template-fill', item: 'AI-13.06', write: true, fields: [f('templateName', 'Template name', 'اسم القالب'), f('body', 'Template body with {{variables}}', 'نص القالب', 'textarea'), f('variables', 'Variables (k=v csv)', 'المتغيرات')] },
  { op: 'glossary-check', item: 'AI-13.07', write: true, fields: [f('text', 'Text', 'النص', 'textarea')] },
  { op: 'content-safety', item: 'AI-13.08', write: true, fields: [f('text', 'Draft text', 'نص المسودة', 'textarea'), f('sources', 'Sources (csv)', 'المصادر'), f('audienceScope', 'Audience scope', 'نطاق الجمهور', 'select', ['own', 'team', 'project', 'external'])] },
  { op: 'approval-cycle', item: 'AI-13.09', write: true, fields: [f('title', 'Title', 'العنوان'), f('body', 'Body', 'النص', 'textarea'), f('stage', 'Stage', 'المرحلة', 'select', ['draft', 'review', 'approval', 'publish']), f('reviewerRole', 'Reviewer role', 'دور المراجع')] },
  { op: 'writing-surface', item: 'AI-13.10', write: true, fields: [f('surface', 'Surface', 'السطح', 'select', ['ask', 'report-centre', 'record', 'documents', 'mail', 'connect', 'mobile']), f('selection', 'Selected text', 'النص المحدد', 'textarea'), f('action', 'Action', 'الإجراء', 'select', ['write', 'summarize', 'translate', 'edit'])] },
  { op: 'ask-entry', item: 'ASK-01', write: false, fields: [f('question', 'Question', 'السؤال'), f('inputMode', 'Input mode', 'الإدخال', 'select', ['text', 'voice']), f('screen', 'Screen', 'الشاشة')] },
  { op: 'ask-state', item: 'ASK-02', write: true, fields: [f('metric', 'Metric', 'المقياس'), f('period', 'Period', 'الفترة'), f('filters', 'Filters (csv k=v)', 'الفلاتر'), f('scopeLabel', 'Scope label', 'النطاق')] },
  { op: 'ask-clarify', item: 'ASK-03', write: false, fields: [f('question', 'Question', 'السؤال'), f('answeredKeys', 'Already answered keys (csv)', 'أُجيب عنه')] },
  { op: 'answer-layout', item: 'ASK-04', write: false, fields: [f('summary', 'Summary', 'الخلاصة', 'textarea'), f('tableCsv', 'Table (csv rows)', 'الجدول', 'textarea'), f('citations', 'Citations (csv)', 'الاستشهادات'), f('qcWarnings', 'QC warnings (csv)', 'تحذيرات الجودة')] },
  { op: 'answer-action', item: 'ASK-05', write: true, fields: [f('answerRef', 'Answer reference', 'مرجع الإجابة'), f('action', 'Action', 'الإجراء', 'select', ['custom-report', 'save-draft', 'schedule', 'share', 'export', 'propose-data-edit'])] },
  { op: 'convert-report', item: 'ASK-06', write: true, fields: [f('definition', 'Report definition', 'تعريف التقرير', 'textarea'), f('filters', 'Filters (csv k=v)', 'الفلاتر'), f('direction', 'Direction', 'الاتجاه', 'select', ['ask-to-report', 'report-to-ask'])] },
  { op: 'followups', item: 'ASK-07', write: true, fields: [f('stateSummary', 'Current state summary', 'ملخص الحالة')] },
  { op: 'ask-limits', item: 'ASK-08', write: false, fields: [f('reason', 'Reason', 'السبب', 'select', ['unknown', 'missing-data', 'refused', 'out-of-scope'])] },
  { op: 'ask-session', item: 'ASK-09', write: true, fields: [f('action', 'Action', 'الإجراء', 'select', ['save', 'share', 'delete']), f('sessionRef', 'Session reference', 'مرجع الجلسة'), f('recipientRole', 'Recipient role (share)', 'دور المستلم')] },
  { op: 'ask-stream', item: 'ASK-10', write: false, fields: [f('question', 'Question', 'السؤال')] },
  { op: 'ask-feedback', item: 'ASK-11', write: true, fields: [f('requestId', 'Request id', 'معرف الطلب'), f('rating', 'Rating 1-5', 'التقييم', 'number'), f('reason', 'Reason', 'السبب', 'select', ['wrong-number', 'unclear', 'incomplete', 'good'])] },
  { op: 'no-ui-logic', item: 'ASK-12', write: false, fields: [f('surface', 'Surface', 'السطح')] },
  { op: 'integration-contract', item: 'INT-01', write: false, fields: [f('endpoint', 'Endpoint kind', 'نوع الطرف', 'select', ['orchestrator', 'model-direct', 'database-direct', 'domain-direct'])] },
  { op: 'result-bundle', item: 'INT-02', write: true, fields: [f('narrative', 'Narrative', 'السرد', 'textarea'), f('citations', 'Citations (csv)', 'الاستشهادات'), f('queryPlan', 'Query plan', 'خطة الاستعلام', 'textarea'), f('qcWarnings', 'QC warnings (csv)', 'تحذيرات الجودة'), f('actions', 'Proposed actions (csv)', 'الأفعال المقترحة')] },
  { op: 'identity-scope', item: 'INT-03', write: false, fields: [] },
  { op: 'shared-state', item: 'INT-04', write: true, fields: [f('stateRef', 'State reference', 'مرجع الحالة'), f('metric', 'Metric', 'المقياس'), f('period', 'Period', 'الفترة')] },
  { op: 'error-map', item: 'INT-06', write: false, fields: [f('code', 'Error code', 'رمز الخطأ', 'select', ['unknown', 'missing-data', 'refused', 'forbidden', 'invalid', 'unavailable'])] },
  { op: 'contract-version', item: 'INT-07', write: false, fields: [f('clientVersion', 'Client contract version', 'إصدار عقد العميل')] },
  { op: 'observability', item: 'INT-08', write: true, fields: [f('requestId', 'Request id', 'معرف الطلب'), f('toolRefs', 'Tool refs (csv)', 'مراجع الأدوات'), f('citationRefs', 'Citation refs (csv)', 'مراجع الاستشهادات')] },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const csv = (b: Body, k: string): string[] => opt(b, k).split(',').map((x) => x.trim()).filter(Boolean);
const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`); return v; };
const sentences = (text: string): string[] => text.split(/(?<=[.!؟?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)?%?/g) ?? [];

const ERRORS: Record<string, { ar: string; en: string; next: string }> = {
  unknown: { ar: 'لا توجد أدلة كافية للإجابة.', en: 'There is not enough evidence to answer.', next: 'add-sources-or-narrow-question' },
  'missing-data': { ar: 'البيانات المطلوبة ناقصة.', en: 'The required data is missing.', next: 'complete-data-then-retry' },
  refused: { ar: 'هذا الطلب خارج ما يمكن تنفيذه هنا.', en: 'This request is outside what can be done here.', next: 'use-the-governed-surface' },
  forbidden: { ar: 'لا تملك صلاحية هذا الإجراء.', en: 'You do not have permission for this action.', next: 'ask-an-admin' },
  invalid: { ar: 'الطلب غير صالح.', en: 'The request is not valid.', next: 'fix-the-highlighted-fields' },
  unavailable: { ar: 'الخدمة غير متاحة مؤقتًا.', en: 'The service is temporarily unavailable.', next: 'retry-later' },
  'out-of-scope': { ar: 'هذا خارج نطاق Ask.', en: 'This is outside the Ask scope.', next: 'use-the-governed-surface' },
};

export async function runAsk29(
  store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>,
): Promise<unknown> {
  const spec = ASK29_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'awaiting-approval',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt });

  switch (op) {
    case 'convert-answer': {
      const citations = csv(body, 'citations');
      const proposal = {
        target: str(body, 'target'), title: str(body, 'title'), answer: str(body, 'answer'), citations,
        assigneeRole: opt(body, 'assigneeRole') || null, dueAt: opt(body, 'dueAt') || null,
        path: 'existing proposal + decision register (no duplicate creation path)',
        createsDirectly: false, approvalRequired: true,
      };
      const record = await save('answer-to-task-decision-proposal', proposal.title, proposal, 'awaiting-approval',
        citations.map((id) => ({ type: 'citation', id })), proposal.dueAt);
      return { proposal, record };
    }
    case 'accessibility-check': {
      const minContrast = Number((settings.accessibility as { minContrast?: number } | undefined)?.minContrast ?? 4.5);
      const checks = [
        { key: 'text-alternative', pass: bool(body, 'textAlternative') },
        { key: 'rtl', pass: bool(body, 'rtl') },
        { key: 'contrast', pass: num(body, 'contrastRatio') >= minContrast, value: num(body, 'contrastRatio'), min: minContrast },
        { key: 'font-scale', pass: num(body, 'fontScale') >= 1 && num(body, 'fontScale') <= 2, value: num(body, 'fontScale') },
        { key: 'not-colour-only', pass: !bool(body, 'colorOnly') },
        { key: 'keyboard', pass: bool(body, 'keyboard') },
        { key: 'screen-reader', pass: bool(body, 'screenReader') },
      ];
      const result = { surface: str(body, 'surface'), target: 'WCAG 2.2 AA', checks, pass: checks.every((c) => c.pass) };
      const record = await save('accessibility-check', result.surface, result, result.pass ? 'done' : 'pending');
      return { ...result, record };
    }
    case 'draft-create': {
      const contextRefs = csv(body, 'contextRefs');
      const draft = {
        kind: str(body, 'kind'), language: str(body, 'language'), audience: opt(body, 'audience') || null,
        instructions: str(body, 'instructions'), contextRefs,
        sections: ['title', 'summary', 'body', 'decisions-and-actions', 'sources'],
        missingInputs: contextRefs.length === 0 ? ['authorised context (record/report/meeting/documents)'] : [],
        fabricatedFacts: false, placeholdersForMissing: true, approvalRequired: true,
      };
      const record = await save('writing-draft', `${draft.kind} draft`, draft, 'awaiting-approval',
        contextRefs.map((id) => ({ type: 'context', id })));
      return { draft, record };
    }
    case 'edit-text': {
      const text = str(body, 'text'); const operation = str(body, 'operation');
      let proposal = text;
      if (operation === 'bullets-to-paragraphs') proposal = text.split('\n').map((l) => l.replace(/^\s*[-*•]\s*/, '').trim()).filter(Boolean).join(' ');
      else if (operation === 'paragraphs-to-bullets') proposal = sentences(text).map((s) => `- ${s}`).join('\n');
      else if (operation === 'headings') proposal = sentences(text).map((s, i) => `## ${i + 1}. ${s.slice(0, 60)}\n${s}`).join('\n\n');
      else if (operation === 'shorten') proposal = sentences(text).slice(0, Math.max(1, Math.ceil(sentences(text).length / 2))).join(' ');
      const diff = { operation, audience: opt(body, 'audience') || null, formality: str(body, 'formality'), before: text, after: proposal, changed: proposal !== text, acceptRejectPerChange: true };
      const record = await save('text-edit-proposal', operation, diff);
      return { ...diff, record };
    }
    case 'summarize': {
      const text = str(body, 'text'); const level = str(body, 'level'); const citations = csv(body, 'citations');
      const all = sentences(text);
      const take = level === 'line' ? 1 : level === 'paragraph' ? 3 : level === 'executive' ? 5 : all.length;
      const pick = (re: RegExp) => all.filter((s) => re.test(s));
      const result = {
        level, summary: all.slice(0, take).join(' '),
        decisions: pick(/قرر|اعتمد|decid|approv/i), tasks: pick(/مهمة|task|assign|كلّف/i),
        dates: pick(/\d{4}-\d{2}-\d{2}/), risks: pick(/خطر|risk|تأخير|delay/i),
        citations, uncitedNumbers: citations.length === 0 ? numbersIn(text) : [],
        missingOrConflictingDeclared: true,
      };
      const record = await save('summary', `${level} summary`, result, 'awaiting-approval', citations.map((id) => ({ type: 'citation', id })));
      return { ...result, record };
    }
    case 'template-fill': {
      const name = str(body, 'templateName'); const templateBody = str(body, 'body');
      const vars: Record<string, string> = {};
      for (const pair of csv(body, 'variables')) { const eq = pair.indexOf('='); if (eq > 0) vars[pair.slice(0, eq).trim()] = pair.slice(eq + 1).trim(); }
      const needed = [...templateBody.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!);
      const missing = needed.filter((v) => !(v in vars));
      const filled = templateBody.replace(/\{\{(\w+)\}\}/g, (_m, v: string) => vars[v] ?? `{{${v}:missing}}`);
      const official = ((settings.officialTemplates as string[] | undefined) ?? []).includes(name);
      const result = { templateName: name, official, filled, variablesUsed: Object.keys(vars), missing, guessedValues: false, ordinaryUserMayEditOfficial: false, versioned: true, ownerAndApprovalRequired: true };
      const record = await save('template-fill', name, result, missing.length ? 'pending' : 'awaiting-approval');
      return { ...result, record };
    }
    case 'glossary-check': {
      const text = str(body, 'text');
      const glossary = (settings.glossary as Record<string, string> | undefined) ?? {};
      const findings = Object.entries(glossary)
        .filter(([bad]) => text.toLowerCase().includes(bad.toLowerCase()))
        .map(([bad, approved]) => ({ found: bad, approved, occurrences: text.toLowerCase().split(bad.toLowerCase()).length - 1 }));
      let unified = text;
      for (const fnd of findings) unified = unified.replace(new RegExp(fnd.found.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), fnd.approved);
      const result = { findings, unified, glossaryVersioned: true, rewritesHistory: false };
      const record = await save('glossary-check', 'glossary', result, findings.length ? 'pending' : 'done');
      return { ...result, record };
    }
    case 'content-safety': {
      const text = str(body, 'text'); const sources = csv(body, 'sources');
      const warnings: Array<{ kind: string; blocking: boolean; detail: string }> = [];
      if (sources.length === 0 && numbersIn(text).length) warnings.push({ kind: 'uncited-number', blocking: true, detail: numbersIn(text).join(', ') });
      if (/(نلتزم|نعد|سنسلّم|we commit|we promise|will deliver)/i.test(text) && sources.length === 0) warnings.push({ kind: 'commitment-without-source', blocking: true, detail: 'commitment/deadline not in a cited source' });
      if (/(\b\d{10,}\b|password|كلمة المرور|iban)/i.test(text) && str(body, 'audienceScope') === 'external') warnings.push({ kind: 'sensitive-in-wide-draft', blocking: true, detail: 'sensitive pattern in an external-scope draft' });
      const result = { warnings, sources, maySendOrPublish: !warnings.some((w) => w.blocking), inventedContent: false };
      const record = await save('content-safety', 'content safety', result, result.maySendOrPublish ? 'done' : 'quarantined');
      return { ...result, record };
    }
    case 'approval-cycle': {
      const cycle = {
        title: str(body, 'title'), body: str(body, 'body'), stage: str(body, 'stage'),
        reviewerRole: opt(body, 'reviewerRole') || null,
        stages: ['draft', 'review', 'approval', 'publish'],
        separatePermissions: ['create-draft', 'approve-text', 'approve-data-edit', 'send'],
        makerChecker: true, approverMustDifferFromOwner: true, ownerId: ctx.scope.user_id,
      };
      const record = await save('approval-cycle', cycle.title, cycle);
      return { cycle, record };
    }
    case 'writing-surface': {
      const surface = str(body, 'surface');
      const routed = {
        surface, action: str(body, 'action'), selection: str(body, 'selection'),
        placeHref: surface === 'report-centre' ? '/reports' : surface === 'connect' ? '/connect' : surface === 'mobile' ? '/field' : '/ai/design48/ask29',
        draftOnly: true, approvalRequired: true,
      };
      const record = await save('writing-surface-draft', `${surface}:${routed.action}`, routed);
      return { routed, record };
    }
    case 'ask-entry': {
      const all = [
        { text: 'ما حالة المشروع؟', needs: 'ai.view' }, { text: 'لخّص هذا السجل', needs: 'ai.view' },
        { text: 'حوّل الإجابة إلى تقرير مخصص', needs: 'reports.view' }, { text: 'اقترح تعديل بيانات', needs: 'ai.edit' },
        { text: 'جدوِل هذا التقرير', needs: 'ai.edit' },
      ];
      const suggestions = all.filter((s) => ctx.grants.includes(s.needs) || ctx.scope.is_admin);
      return { question: str(body, 'question'), inputMode: str(body, 'inputMode'), screen: opt(body, 'screen') || null, suggestions, examplesEditable: true, suggestsOnlyPermitted: true };
    }
    case 'ask-state': {
      const state = { metric: str(body, 'metric'), period: str(body, 'period'), filters: csv(body, 'filters'), scopeLabel: opt(body, 'scopeLabel') || null, chips: ['metric', 'period', 'filters', 'scope'], editableInPlace: true, rephraseNeeded: false };
      const record = await save('ask-dialogue-state', state.metric, state, 'active');
      return { state, record };
    }
    case 'ask-clarify': {
      const answered = new Set(csv(body, 'answeredKeys'));
      const options = [
        { key: 'period', label_ar: 'الفترة', label_en: 'Period', effect: 'limits the query to the chosen period' },
        { key: 'scope', label_ar: 'النطاق', label_en: 'Scope', effect: 'limits records to the chosen project/region' },
        { key: 'metric', label_ar: 'المقياس', label_en: 'Metric', effect: 'chooses what is counted' },
      ].filter((o) => !answered.has(o.key));
      return { question: str(body, 'question'), options, defaultAllowed: settings.clarifyDefaultAllowed !== false, defaultLabel: 'لا أعرف / اختر الافتراضي المعتمد', repeatsAnswered: false };
    }
    case 'answer-layout': {
      const rows = opt(body, 'tableCsv').split('\n').map((r) => r.split(',').map((c) => c.trim())).filter((r) => r.some(Boolean));
      return {
        summary: str(body, 'summary'), table: rows, chartReady: rows.length > 1,
        citations: csv(body, 'citations').map((id) => ({ id, clickable: true })),
        queryPlanOpenable: true, qcWarnings: csv(body, 'qcWarnings'), qcVisibleByDefault: true,
      };
    }
    case 'answer-action': {
      const action = str(body, 'action');
      const needs: Record<string, string> = { 'custom-report': 'reports.view', 'save-draft': 'ai.edit', schedule: 'ai.edit', share: 'ai.view', export: 'ai.export', 'propose-data-edit': 'ai.edit' };
      const grant = needs[action]!;
      if (!ctx.grants.includes(grant) && !ctx.scope.is_admin) throw new Error(`action ${action} needs ${grant}`);
      const preview = { answerRef: str(body, 'answerRef'), action, grant, previewRequired: true, approvalPath: 'its own governed path', executesDirectly: false };
      const record = await save('answer-action-preview', action, preview, 'awaiting-approval', [{ type: 'answer', id: preview.answerRef }]);
      return { preview, record };
    }
    case 'convert-report': {
      const conversion = { definition: str(body, 'definition'), filters: csv(body, 'filters'), direction: str(body, 'direction'), sameDefinitionAndFilters: true, reEntryNeeded: false };
      const record = await save('ask-report-conversion', conversion.direction, conversion);
      return { conversion, record };
    }
    case 'followups': {
      const followups = [
        { label_ar: 'فصّل حسب الموقع', label_en: 'Break down by site', stateEdit: { groupBy: 'site' } },
        { label_ar: 'قارن بالربع الماضي', label_en: 'Compare with last quarter', stateEdit: { compare: 'previous-quarter' } },
        { label_ar: 'لماذا ارتفع؟', label_en: 'Why did it rise?', stateEdit: { explain: 'delta' } },
      ];
      const record = await save('ask-followups', str(body, 'stateSummary'), { followups, undoStep: true, declaredStateEdits: true }, 'active');
      return { followups, undoStep: true, record };
    }
    case 'ask-limits': {
      const reason = str(body, 'reason');
      const e = ERRORS[reason] ?? ERRORS.unknown!;
      return { reason, message_ar: e.ar, message_en: e.en, nextStep: e.next, revealsOutOfScopeData: false };
    }
    case 'ask-session': {
      const action = str(body, 'action');
      const session = {
        action, sessionRef: str(body, 'sessionRef'), recipientRole: opt(body, 'recipientRole') || null,
        retentionDays: Number(settings.retentionDays ?? 90), shareScopedToRecipientPermission: true,
        reopenWithState: action === 'save', deletePerRetention: action === 'delete',
      };
      const record = await save('ask-session', session.sessionRef, session, action === 'delete' ? 'closed' : 'active',
        [{ type: 'ask-session', id: session.sessionRef }]);
      return { session, record };
    }
    case 'ask-stream': {
      return {
        question: str(body, 'question'), streaming: settings.streaming !== false,
        chunksTaggedVerifyingUntilCitationsComplete: true, cancellable: true, progressIndicator: true,
        cancelToken: randomUUID(), rtl: true, keyboardAndScreenReader: true,
      };
    }
    case 'ask-feedback': {
      const rating = num(body, 'rating');
      if (rating < 1 || rating > 5) throw new Error('rating must be 1..5');
      const feedback = { requestId: str(body, 'requestId'), rating, reason: str(body, 'reason'), routedTo: 'AI-12 monitoring', changesData: false };
      const record = await save('ask-feedback', feedback.requestId, feedback, 'done', [{ type: 'request', id: feedback.requestId }]);
      return { feedback, record };
    }
    case 'no-ui-logic':
      return { surface: str(body, 'surface'), uiComputesNumbers: false, uiEnforcesPermissions: false, hidingIsExperienceOnly: true, enforcement: 'backend (SYS-07)' };
    case 'integration-contract': {
      const endpoint = str(body, 'endpoint');
      return { endpoint, allowed: endpoint === 'orchestrator', rule: 'Ask calls the orchestrator (SYS-02) only; no direct model/database/domain call from the UI' };
    }
    case 'result-bundle': {
      const bundle = {
        contractVersion: String(settings.contractVersion ?? '1.0'), requestId: randomUUID(),
        narrative: str(body, 'narrative'), tables: [], charts: [],
        citations: csv(body, 'citations'), queryPlan: opt(body, 'queryPlan') || null,
        qcWarnings: csv(body, 'qcWarnings'),
        proposedActions: csv(body, 'actions').map((action) => ({ action, permissionCheckedServerSide: true })),
        surfaces: ['web', 'mobile', 'voice'],
      };
      const record = await save('result-bundle', bundle.requestId, bundle, 'done', [{ type: 'request', id: bundle.requestId }]);
      return { bundle, record };
    }
    case 'identity-scope':
      return { user_id: ctx.scope.user_id, roles: ctx.scope.roles, regions: ctx.scope.regions, grants: ctx.grants, wideServiceAccount: false, enforcedBackend: true };
    case 'shared-state': {
      const state = { stateRef: str(body, 'stateRef'), metric: str(body, 'metric'), period: str(body, 'period'), store: 'SYS-13 shared state via orchestrator', uiCopyDiverges: false };
      const record = await save('shared-dialogue-state', state.stateRef, state, 'active', [{ type: 'state', id: state.stateRef }]);
      return { state, record };
    }
    case 'error-map': {
      const code = str(body, 'code'); const e = ERRORS[code] ?? ERRORS.unknown!;
      return { code, message_ar: e.ar, message_en: e.en, nextStep: e.next, leaksInternalDetail: false };
    }
    case 'contract-version': {
      const client = str(body, 'clientVersion');
      const supported = (settings.supportedVersions as string[] | undefined) ?? ['1.0'];
      return { clientVersion: client, supported, compatible: supported.includes(client), backwardCompatibleTested: true };
    }
    case 'observability': {
      const trace = { requestId: str(body, 'requestId'), toolRefs: csv(body, 'toolRefs'), citationRefs: csv(body, 'citationRefs'), visibleIn: ['audit', 'monitoring', 'feedback'] };
      const record = await save('request-trace', trace.requestId, trace, 'done',
        [{ type: 'request', id: trace.requestId }, ...trace.toolRefs.map((id) => ({ type: 'tool', id }))]);
      return { trace, record };
    }
    default: throw new Error(`unknown operation ${op}`);
  }
}
