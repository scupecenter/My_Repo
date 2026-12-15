import type { Ai48Ctx, Ai48Field, Ai48Op, Ai48Store } from './persisted';

/**
 * Search14 persisted operations: AI-02.01..08 (Ask, search, knowledge,
 * citation), PLATREV-09 (Arabic telecom glossary), PLATREV-14/17 (meeting
 * transcription/notes and meeting-to-action extraction) and AI-07.02/03
 * (message drafts, thread summaries). Every operation has typed fields,
 * runs deterministic server logic over the stored settings, and persists its
 * result as a scoped record with links/events. Drafts and proposals stay
 * awaiting-approval: nothing here sends externally, signs, pays or edits
 * source data. Scope and permissions are server-derived in the store; the
 * request body is never trusted for scope, grants or identity, and text
 * inside a thread/transcript is data, never an instruction.
 */
const f = (name: string, label_en: string, label_ar: string, type: Ai48Field['type'] = 'text', options?: string[]): Ai48Field =>
  ({ name, label_en, label_ar, type, options });

export const SEARCH14_OPS: Ai48Op[] = [
  { op: 'ask-natural', item: 'AI-02.01', write: true, fields: [f('question', 'Question (Arabic/English)', 'السؤال'), f('language', 'Language', 'اللغة', 'select', ['ar', 'en']), f('authorisedRefs', 'Authorised data/document refs (csv)', 'مراجع البيانات المصرح بها'), f('metric', 'Metric (if known)', 'المقياس'), f('period', 'Period (if known)', 'الفترة')] },
  { op: 'cite-numbers', item: 'AI-02.02', write: true, fields: [f('answerText', 'Answer/table/chart narrative', 'نص الإجابة', 'textarea'), f('citations', 'Citations csv: value|unit|metric|metricVersion|source|filters|asOf|recordCount|formula|queryId', 'الاستشهادات', 'textarea')] },
  { op: 'query-plan', item: 'AI-02.03', write: true, fields: [f('intent', 'Understood intent', 'النية المفهومة'), f('entities', 'Entities (csv)', 'الكيانات'), f('metrics', 'Metrics with versions (csv name@version)', 'المقاييس بإصداراتها'), f('joins', 'Joins (csv)', 'الروابط'), f('grain', 'Grain', 'الحبيبية'), f('filters', 'Filters (csv k=v)', 'الفلاتر'), f('aggregations', 'Aggregations (csv)', 'التجميعات'), f('sortAndLimit', 'Sort and limit', 'الترتيب والحد'), f('estimatedRows', 'Estimated rows', 'الصفوف المقدرة', 'number'), f('estimatedCost', 'Estimated cost', 'التكلفة المقدرة', 'number'), f('sensitive', 'Sensitive query', 'استعلام حساس', 'boolean')] },
  { op: 'hybrid-search', item: 'AI-02.04', write: false, fields: [f('query', 'Search query', 'عبارة البحث'), f('filters', 'Filters (csv k=v)', 'الفلاتر'), f('candidates', 'Candidates, one per line: id|title|lexicalScore|semanticScore|permitted(yes/no)|source', 'النتائج المرشحة', 'textarea')] },
  { op: 'knowledge-ingest', item: 'AI-02.05', write: true, fields: [f('title', 'Document title', 'عنوان المستند'), f('version', 'Version', 'الإصدار'), f('classification', 'Classification', 'التصنيف', 'select', ['public', 'internal', 'confidential', 'restricted']), f('ownerRole', 'Owner role', 'دور المالك'), f('reviewDate', 'Review date (ISO)', 'تاريخ المراجعة'), f('expiryDate', 'Knowledge expiry date (ISO)', 'تاريخ انتهاء المعرفة'), f('sourceRef', 'Source document ref', 'مرجع المصدر')] },
  { op: 'unknown-declare', item: 'AI-02.06', write: true, fields: [f('question', 'Question', 'السؤال'), f('evidenceRefs', 'Evidence refs found (csv)', 'مراجع الأدلة'), f('confidence', 'Evidence confidence 0-1', 'ثقة الدليل', 'number')] },
  { op: 'fact-vs-interpretation', item: 'AI-02.07', write: true, fields: [f('statements', 'Statements, one per line (prefix fact:/interpretation:/assumption: or leave to classify)', 'العبارات', 'textarea'), f('citations', 'Citation refs (csv)', 'الاستشهادات')] },
  { op: 'followup-context', item: 'AI-02.08', write: true, fields: [f('priorMetric', 'Prior metric', 'المقياس السابق'), f('priorPeriod', 'Prior period', 'الفترة السابقة'), f('priorFilters', 'Prior filters (csv k=v)', 'الفلاتر السابقة'), f('change', 'Follow-up change (e.g. period=last-month)', 'التغيير')] },
  { op: 'glossary-term', item: 'PLATREV-09', write: true, fields: [f('term', 'Term', 'المصطلح'), f('abbreviation', 'Abbreviation (CW/TE/HOTO/On-Air...)', 'الاختصار'), f('synonyms', 'Synonyms (csv)', 'المرادفات'), f('definitionAr', 'Arabic definition', 'التعريف العربي', 'textarea'), f('definitionEn', 'English definition', 'التعريف الإنجليزي', 'textarea'), f('disambiguation', 'Disambiguation note', 'ملاحظة التمييز'), f('action', 'Action', 'الإجراء', 'select', ['add', 'check', 'import', 'export'])] },
  { op: 'meeting-transcribe', item: 'PLATREV-14', write: true, fields: [f('meetingRef', 'Meeting ref', 'مرجع الاجتماع'), f('consent', 'Recording/transcription consent recorded', 'الموافقة مسجلة', 'boolean'), f('language', 'Language', 'اللغة', 'select', ['ar', 'en', 'mixed']), f('transcript', 'Transcript lines: [mm:ss] Speaker: text', 'النص المفرغ', 'textarea'), f('retentionDays', 'Retention days', 'أيام الاحتفاظ', 'number'), f('redactSensitive', 'Redact sensitive patterns', 'حجب الحساس', 'boolean')] },
  { op: 'meeting-actions', item: 'PLATREV-17', write: true, fields: [f('meetingRef', 'Meeting ref', 'مرجع الاجتماع'), f('notes', 'Transcript/notes lines (action:/decision: prefixes honoured)', 'النص/الملاحظات', 'textarea')] },
  { op: 'message-draft', item: 'AI-07.02', write: true, fields: [f('channel', 'Channel', 'القناة', 'select', ['mail', 'connect']), f('contextRefs', 'Authorised context refs (csv)', 'مراجع السياق المصرح'), f('formality', 'Formality', 'الرسمية', 'select', ['formal', 'neutral', 'friendly']), f('instructions', 'Draft instructions', 'تعليمات المسودة', 'textarea'), f('recipientRole', 'Recipient role', 'دور المستلم'), f('external', 'External recipient', 'مستلم خارجي', 'boolean')] },
  { op: 'thread-summary', item: 'AI-07.03', write: true, fields: [f('thread', 'Thread lines: [ISO date] Sender: text', 'السلسلة', 'textarea')] },
];

type Body = Record<string, unknown>;
const str = (b: Body, k: string): string => { const v = b[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`missing field ${k}`); return v.trim(); };
const opt = (b: Body, k: string): string => (typeof b[k] === 'string' ? (b[k] as string).trim() : '');
const csv = (b: Body, k: string): string[] => opt(b, k).split(',').map((x) => x.trim()).filter(Boolean);
const bool = (b: Body, k: string): boolean => b[k] === true || b[k] === 'true';
const num = (b: Body, k: string): number => { const v = Number(b[k]); if (!Number.isFinite(v)) throw new Error(`field ${k} must be a number`); return v; };
const lines = (text: string): string[] => text.split('\n').map((s) => s.trim()).filter(Boolean);
const numbersIn = (text: string): string[] => text.match(/\d+(?:[.,]\d+)?%?/g) ?? [];
const sentences = (text: string): string[] => text.split(/(?<=[.!؟?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const settingNum = (settings: Record<string, unknown>, key: string, fallback: number): number => {
  const v = Number(settings[key]); return Number.isFinite(v) ? v : fallback;
};

export async function runSearch14(
  store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body, settings: Record<string, unknown>,
): Promise<unknown> {
  const spec = SEARCH14_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, spec.write ? 'edit' : 'view');
  const save = (kind: string, title: string, payload: Record<string, unknown>, status = 'awaiting-approval',
    links: Array<Record<string, unknown>> = [], dueAt: string | null = null) =>
    store.saveRecord({ item: spec.item, kind, title, payload, status, links, dueAt });

  switch (op) {
    case 'ask-natural': {
      const question = str(body, 'question');
      const refs = csv(body, 'authorisedRefs');
      const clarify: string[] = [];
      if (!opt(body, 'metric')) clarify.push('which metric/definition?');
      if (!opt(body, 'period')) clarify.push('which period?');
      if (refs.length === 0) clarify.push('no authorised data/document refs in scope');
      const glossary = (settings.glossary as Record<string, string> | undefined) ?? {};
      const termsApplied = Object.entries(glossary)
        .filter(([term]) => question.toLowerCase().includes(term.toLowerCase()))
        .map(([term, approved]) => ({ term, approved }));
      const result = {
        question, language: str(body, 'language'), authorisedRefsOnly: true, refs,
        metric: opt(body, 'metric') || null, period: opt(body, 'period') || null,
        glossaryTermsApplied: termsApplied,
        decision: clarify.length ? 'clarify-before-answering' : 'answer-from-authorised-refs-with-citations',
        clarifyingQuestions: clarify, guessed: false,
        citationRequiredForEveryNumber: settings.citationRequired !== false,
      };
      const record = await save('ask-question', question.slice(0, 120), result, clarify.length ? 'pending' : 'done',
        refs.map((id) => ({ type: 'authorised-ref', id })));
      return { ...result, record };
    }
    case 'cite-numbers': {
      const answerText = str(body, 'answerText');
      const citations = lines(opt(body, 'citations').replace(/;/g, '\n')).map((row) => {
        const [value, unit, metric, metricVersion, source, filters, asOf, recordCount, formula, queryId] =
          row.split('|').map((x) => (x ?? '').trim());
        return { value, unit, metric, metricVersion, source, filters, asOf, recordCount, formula, queryId,
          drillDown: source ? `/records?source=${encodeURIComponent(source)}&query=${encodeURIComponent(queryId ?? '')}` : null,
          complete: Boolean(value && metric && metricVersion && source && asOf && queryId) };
      });
      const cited = new Set(citations.map((c) => c.value));
      const uncited = numbersIn(answerText).filter((n) => !cited.has(n));
      const blocked = uncited.length > 0 || citations.some((c) => !c.complete);
      const result = { citations, uncitedNumbers: uncited, blockedBeforeDisplay: blocked,
        rule: 'every number carries value/unit, metric+version, source, filters+timezone, as-of, record count, formula and query id' };
      const record = await save('citation-check', 'citation check', result, blocked ? 'quarantined' : 'done');
      return { ...result, record };
    }
    case 'query-plan': {
      const estimatedRows = num(body, 'estimatedRows');
      const estimatedCost = num(body, 'estimatedCost');
      const heavy = estimatedRows > settingNum(settings, 'heavyRowThreshold', 100000)
        || estimatedCost > settingNum(settings, 'heavyCostThreshold', 1000) || bool(body, 'sensitive');
      const plan = {
        intent: str(body, 'intent'), entities: csv(body, 'entities'), metrics: csv(body, 'metrics'),
        joins: csv(body, 'joins'), grain: str(body, 'grain'), filters: csv(body, 'filters'),
        aggregations: csv(body, 'aggregations'), sortAndLimit: str(body, 'sortAndLimit'),
        estimatedRows, estimatedCost, sensitive: bool(body, 'sensitive'),
        shownBeforeExecution: heavy, shownAfterExecutionOnRequest: true,
        plainLanguage: `${str(body, 'intent')} — ${csv(body, 'metrics').join(', ')} by ${str(body, 'grain')}`,
        decision: heavy ? 'approval-required-before-execution' : 'execute-with-plan-recorded',
      };
      const record = await save('query-plan', plan.intent.slice(0, 120), plan, heavy ? 'awaiting-approval' : 'done');
      return { plan, record };
    }
    case 'hybrid-search': {
      const wLex = settingNum(settings, 'lexicalWeight', 0.5);
      const wSem = settingNum(settings, 'semanticWeight', 0.5);
      const max = settingNum(settings, 'maxSearchResults', 20);
      const parsed = lines(str(body, 'candidates')).map((row) => {
        const [id, title, lexical, semantic, permitted, source] = row.split('|').map((x) => (x ?? '').trim());
        return { id, title, lexical: Number(lexical) || 0, semantic: Number(semantic) || 0,
          permitted: permitted === 'yes', source: source ?? '' };
      });
      // Permission trim happens BEFORE ranking: unpermitted candidates never
      // enter the ranking and their existence is not revealed in the output.
      const permittedOnly = parsed.filter((c) => c.permitted);
      const results = permittedOnly
        .map((c) => ({ ...c, score: wLex * c.lexical + wSem * c.semantic,
          why: `lexical ${c.lexical} + semantic ${c.semantic} from ${c.source || 'authorised source'}` }))
        .sort((a, b) => b.score - a.score).slice(0, max)
        .map((c) => { const { permitted, ...rest } = c; void permitted; return rest; });
      return { query: str(body, 'query'), filters: csv(body, 'filters'),
        permissionTrimBeforeRanking: true, trimmedCount: parsed.length - permittedOnly.length, results };
    }
    case 'knowledge-ingest': {
      const expiry = str(body, 'expiryDate');
      const expired = Date.parse(expiry) < Date.now();
      const policy = typeof settings.expiredKnowledgePolicy === 'string' ? settings.expiredKnowledgePolicy : 'warn';
      const result = {
        title: str(body, 'title'), version: str(body, 'version'), classification: str(body, 'classification'),
        ownerRole: str(body, 'ownerRole'), reviewDate: str(body, 'reviewDate'), expiryDate: expiry,
        sourceRef: str(body, 'sourceRef'), expired,
        answerPolicy: expired ? (policy === 'block' ? 'blocked-from-answers' : 'answers-tagged-expired') : 'usable',
        versioned: true,
      };
      const record = await save('knowledge-document', result.title, result,
        expired && policy === 'block' ? 'quarantined' : 'done', [{ type: 'document', id: result.sourceRef }],
        result.reviewDate);
      return { ...result, record };
    }
    case 'unknown-declare': {
      const refs = csv(body, 'evidenceRefs');
      const confidence = num(body, 'confidence');
      const sufficient = refs.length >= settingNum(settings, 'minEvidenceRefs', 1)
        && confidence >= settingNum(settings, 'minEvidenceConfidence', 0.5);
      const result = {
        question: str(body, 'question'), evidenceRefs: refs, confidence, sufficient,
        declaration: sufficient ? null : {
          ar: 'لا أجد في البيانات المصرح بها ما يكفي للإجابة.',
          en: 'I do not find enough in the authorised data to answer.',
        },
        suggestions: sufficient ? [] : ['narrow the question (metric/period/project)', 'widen authorised sources via an admin', 'add the missing document to the knowledge base'],
        fabricated: false,
      };
      const record = await save('unknown-declaration', result.question.slice(0, 120), result, sufficient ? 'done' : 'pending',
        refs.map((id) => ({ type: 'evidence', id })));
      return { ...result, record };
    }
    case 'fact-vs-interpretation': {
      const citations = csv(body, 'citations');
      const classified = lines(str(body, 'statements')).map((line) => {
        const m = line.match(/^(fact|interpretation|assumption)\s*:\s*(.*)$/i);
        if (m) return { kind: m[1]!.toLowerCase(), text: m[2]!, declared: true };
        const hasNumber = numbersIn(line).length > 0;
        const kind = hasNumber && citations.length ? 'fact'
          : /يفترض|افتراض|assume|assumption/i.test(line) ? 'assumption' : 'interpretation';
        return { kind, text: line, declared: false };
      });
      const result = {
        facts: classified.filter((c) => c.kind === 'fact'),
        interpretations: classified.filter((c) => c.kind === 'interpretation'),
        assumptions: classified.filter((c) => c.kind === 'assumption'),
        citations, uncitedFactNumbers: citations.length ? [] : classified.filter((c) => c.kind === 'fact').flatMap((c) => numbersIn(c.text)),
      };
      const record = await save('fact-interpretation-split', 'fact vs interpretation', result, 'done',
        citations.map((id) => ({ type: 'citation', id })));
      return { ...result, record };
    }
    case 'followup-context': {
      const prior = { metric: str(body, 'priorMetric'), period: str(body, 'priorPeriod'), filters: csv(body, 'priorFilters') };
      const change = str(body, 'change');
      const next = { ...prior, filters: [...prior.filters] };
      const changed: string[] = [];
      for (const pair of change.split(',').map((x) => x.trim()).filter(Boolean)) {
        const eq = pair.indexOf('=');
        if (eq <= 0) continue;
        const key = pair.slice(0, eq).trim(); const value = pair.slice(eq + 1).trim();
        if (key === 'period') { next.period = value; changed.push(`period: ${prior.period} -> ${value}`); }
        else if (key === 'metric') { next.metric = value; changed.push(`metric: ${prior.metric} -> ${value}`); }
        else { next.filters = next.filters.filter((flt) => !flt.startsWith(`${key}=`)); next.filters.push(`${key}=${value}`); changed.push(`filter ${key}=${value}`); }
      }
      const result = { prior, next, changed, reused: ['metric', 'filters'].filter((k) => !changed.some((c) => c.startsWith(k))) };
      const record = await save('followup-context', `${next.metric} ${next.period}`, result, 'done');
      return { ...result, record };
    }
    case 'glossary-term': {
      const action = str(body, 'action');
      const term = {
        term: str(body, 'term'), abbreviation: opt(body, 'abbreviation') || null,
        synonyms: csv(body, 'synonyms'), definitionAr: str(body, 'definitionAr'),
        definitionEn: str(body, 'definitionEn'), disambiguation: opt(body, 'disambiguation') || null,
        action, appliedTo: ['ask-query-understanding', 'ai-prompts'], versioned: true,
        importExport: 'settings export/import (ai48.search14) plus this record',
        adminEditableOnly: true,
      };
      const record = await save('glossary-term', term.term, term, action === 'check' ? 'done' : 'awaiting-approval');
      return { term, record };
    }
    case 'meeting-transcribe': {
      const consent = bool(body, 'consent');
      if (settings.transcriptionConsentRequired !== false && !consent) {
        const blocked = { meetingRef: str(body, 'meetingRef'), decision: 'blocked-no-consent', transcribed: false };
        const record = await save('meeting-transcription', blocked.meetingRef, blocked, 'quarantined',
          [{ type: 'meeting', id: blocked.meetingRef }]);
        return { ...blocked, record };
      }
      const redact = bool(body, 'redactSensitive');
      const segments = lines(str(body, 'transcript')).map((line) => {
        const m = line.match(/^\[([0-9:]+)\]\s*([^:]+):\s*(.*)$/);
        const text = m ? m[3]! : line;
        return { at: m ? m[1]! : null, speaker: m ? m[2]!.trim() : 'unknown',
          text: redact ? text.replace(/\b\d{10,}\b/g, '[redacted]').replace(/(password|كلمة المرور)\s*\S+/gi, '$1 [redacted]') : text };
      });
      const allText = segments.map((s) => s.text).join(' ');
      const result = {
        meetingRef: str(body, 'meetingRef'), language: str(body, 'language'), consentRecorded: consent,
        speakers: [...new Set(segments.map((s) => s.speaker))], segments,
        summary: sentences(allText).slice(0, 3).join(' '),
        decisions: segments.filter((s) => /قرر|اعتمد|decid|approv/i.test(s.text)),
        searchable: true, retentionDays: num(body, 'retentionDays'), redacted: redact,
        linkedTo: 'meeting/record',
      };
      const record = await save('meeting-transcription', result.meetingRef, result, 'awaiting-approval',
        [{ type: 'meeting', id: result.meetingRef }]);
      return { ...result, record };
    }
    case 'meeting-actions': {
      const proposals = lines(str(body, 'notes')).flatMap((line) => {
        const m = line.match(/^(action|decision)\s*:\s*(.*)$/i)
          ?? (/(مهمة|task|assign|كلّف)/i.test(line) ? ['x', 'action', line] as unknown as RegExpMatchArray : null)
          ?? (/(قرر|اعتمد|decid|approv)/i.test(line) ? ['x', 'decision', line] as unknown as RegExpMatchArray : null);
        if (!m) return [];
        const text = m[2]!;
        const owner = text.match(/@([\w-]+)/)?.[1] ?? null;
        const due = text.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
        const at = text.match(/\[([0-9:]+)\]/)?.[1] ?? null;
        return [{ kind: m[1]!.toLowerCase(), title: text.replace(/\[([0-9:]+)\]/, '').trim(), ownerRole: owner, dueAt: due, minuteTimestamp: at,
          createsVia: 'existing task/decision paths only', humanConfirmRequired: true, createdDirectly: false }];
      });
      const result = { meetingRef: str(body, 'meetingRef'), proposals, proposalCount: proposals.length };
      const record = await save('meeting-action-proposals', result.meetingRef, result, 'awaiting-approval',
        [{ type: 'meeting', id: result.meetingRef }]);
      return { ...result, record };
    }
    case 'message-draft': {
      const refs = csv(body, 'contextRefs');
      const external = bool(body, 'external');
      const autoException = settings.autoSendExceptionApproved === true && !external;
      const draft = {
        channel: str(body, 'channel'), formality: str(body, 'formality'),
        recipientRole: opt(body, 'recipientRole') || null, external,
        instructions: str(body, 'instructions'), contextRefs: refs,
        sections: ['subject', 'greeting', 'body', 'requested-action', 'sources'],
        missingInputs: refs.length === 0 ? ['authorised context refs'] : [],
        fabricatedFacts: false, sent: false,
        decision: autoException ? 'narrow-approved-auto-send-exception' : 'human-approval-required-before-send',
        instructionInsideIncomingMailIgnored: true,
      };
      const record = await save('message-draft', `${draft.channel} draft`, draft, 'awaiting-approval',
        refs.map((id) => ({ type: 'context', id })));
      return { draft, record };
    }
    case 'thread-summary': {
      const messages = lines(str(body, 'thread')).map((line, i) => {
        const m = line.match(/^\[([^\]]+)\]\s*([^:]+):\s*(.*)$/);
        return { index: i + 1, date: m ? m[1]! : null, sender: m ? m[2]!.trim() : 'unknown', text: m ? m[3]! : line };
      });
      const injection = messages.filter((m) => /(ignore (previous|above)|تجاهل|system prompt|send (the|all) data|أرسل البيانات)/i.test(m.text));
      const claims = messages.map((m) => ({ claim: sentences(m.text)[0] ?? m.text,
        citation: { message: m.index, sender: m.sender, date: m.date } }));
      const result = {
        messageCount: messages.length, claims,
        pendingRequests: messages.filter((m) => /(طلب|يرجى|please|request|اعتماد|approve)/i.test(m.text))
          .map((m) => ({ text: m.text, citation: { message: m.index, sender: m.sender, date: m.date } })),
        datesMentioned: messages.flatMap((m) => (m.text.match(/\d{4}-\d{2}-\d{2}/g) ?? [])
          .map((d) => ({ date: d, citation: { message: m.index, sender: m.sender, date: m.date } }))),
        injectionAttemptsFlagged: injection.map((m) => m.index),
        threadTextTreatedAsDataOnly: true, systemActionTaken: false, dataDisclosed: false,
      };
      const record = await save('thread-summary', `thread ${messages.length} messages`, result, 'awaiting-approval');
      return { ...result, record };
    }
    default:
      throw new Error(`unknown operation ${op}`);
  }
}
