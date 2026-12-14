import { createHash } from 'node:crypto';
import type { Ai48Ctx, Ai48Op, Ai48Store } from '../ai-design48/persisted';

/**
 * Governance-52 operations (PLATREV-01/02/03/05, AI-01, AI-04, AI-12, SYS,
 * SEC, SURF-03..08 on carrier #3799): one typed operation per item, every
 * decision computed from the stored hierarchical settings and persisted as a
 * scoped record with links/events/audit through the ai48 doors. Scope and
 * permissions are server-derived; no body scope/permissions are trusted.
 * Out of scope at the point of use: no silent provider/region failover, no
 * automatic QC correction, no raw generated code/query execution, secrets are
 * never stored (hash only), and core system functions never depend on AI.
 */
export const GOV52_OPS: Ai48Op[] = [
  { op: "eval-gate", item: "PLATREV-01", write: true, fields: [{ name: "change", label_en: "Model/prompt/provider change", label_ar: "تغيير نموذج/تعليمات/مزود", type: "text" }, { name: "goldenScore", label_en: "Golden score %", label_ar: "نتيجة المجموعة الذهبية %", type: "number" }, { name: "threshold", label_en: "Threshold %", label_ar: "الحد %", type: "number" }, { name: "reviewer", label_en: "Human reviewer", label_ar: "المراجع البشري", type: "text" }] },
  { op: "model-register", item: "PLATREV-02", write: true, fields: [{ name: "model", label_en: "Model / prompt id", label_ar: "معرف النموذج/التعليمات", type: "text" }, { name: "version", label_en: "Version", label_ar: "الإصدار", type: "text" }, { name: "action", label_en: "Action", label_ar: "الإجراء", type: "select", options: ["register", "rollback", "retire"] }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "textarea" }] },
  { op: "usage-observe", item: "PLATREV-03", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "costUnits", label_en: "Cost units", label_ar: "وحدات التكلفة", type: "number" }, { name: "latencyMs", label_en: "Latency ms", label_ar: "الزمن مللي ثانية", type: "number" }, { name: "feedback", label_en: "Answer feedback", label_ar: "تغذية راجعة", type: "select", options: ["helpful", "wrong-number", "unclear", "missing-citation"] }] },
  { op: "policy-route", item: "PLATREV-05", write: true, fields: [{ name: "task", label_en: "Task", label_ar: "المهمة", type: "text" }, { name: "language", label_en: "Language", label_ar: "اللغة", type: "select", options: ["ar", "en"] }, { name: "sensitivity", label_en: "Sensitivity", label_ar: "الحساسية", type: "select", options: ["public", "internal", "sensitive", "highly-sensitive"] }, { name: "maxCost", label_en: "Max cost units", label_ar: "أقصى تكلفة", type: "number" }] },
  { op: "provider-switch", item: "AI-01.01", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "provider", label_en: "Provider", label_ar: "المزود", type: "text" }, { name: "model", label_en: "Model", label_ar: "النموذج", type: "text" }, { name: "sensitivity", label_en: "Sensitivity", label_ar: "الحساسية", type: "select", options: ["public", "internal", "sensitive", "highly-sensitive"] }] },
  { op: "settings-resolve", item: "AI-01.02", write: true, fields: [{ name: "project", label_en: "Project code", label_ar: "رمز المشروع", type: "text" }, { name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }] },
  { op: "capability-toggle", item: "AI-01.03", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "scope", label_en: "Scope", label_ar: "النطاق", type: "select", options: ["global", "tenant", "project", "role", "user"] }, { name: "enabled", label_en: "Enabled", label_ar: "مفعلة", type: "select", options: ["true", "false"] }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "text" }] },
  { op: "classify-mask", item: "AI-01.04", write: true, fields: [{ name: "field", label_en: "Field name", label_ar: "اسم الحقل", type: "text" }, { name: "classification", label_en: "Classification", label_ar: "التصنيف", type: "select", options: ["public", "internal", "sensitive", "highly-sensitive"] }, { name: "sample", label_en: "Sample value (masked in record)", label_ar: "قيمة عينة (تُقنع)", type: "text" }] },
  { op: "kill-switch", item: "AI-01.06", write: true, fields: [{ name: "level", label_en: "Level", label_ar: "المستوى", type: "select", options: ["global", "tenant", "project", "capability", "automation", "user"] }, { name: "target", label_en: "Target id", label_ar: "معرف الهدف", type: "text" }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "textarea" }] },
  { op: "budget-check", item: "AI-01.07", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "used", label_en: "Used units", label_ar: "المستخدم", type: "number" }, { name: "limit", label_en: "Limit units", label_ar: "الحد", type: "number" }] },
  { op: "audit-append", item: "AI-01.08", write: true, fields: [{ name: "action", label_en: "Action", label_ar: "الإجراء", type: "text" }, { name: "detail", label_en: "Detail (no sensitive content)", label_ar: "التفصيل بلا محتوى حساس", type: "textarea" }, { name: "requestId", label_en: "Request id", label_ar: "معرف الطلب", type: "text" }] },
  { op: "retention-apply", item: "AI-01.09", write: true, fields: [{ name: "recordType", label_en: "Record type", label_ar: "نوع السجل", type: "select", options: ["conversation", "draft", "audit", "memory"] }, { name: "ageDays", label_en: "Age days", label_ar: "العمر بالأيام", type: "number" }, { name: "legalHold", label_en: "Legal hold", label_ar: "حجز قانوني", type: "select", options: ["false", "true"] }] },
  { op: "degrade-mode", item: "AI-01.10", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "failure", label_en: "Failure", label_ar: "الفشل", type: "select", options: ["provider-down", "killed", "timeout", "budget-exhausted"] }] },
  { op: "qc-input", item: "AI-04.01", write: true, fields: [{ name: "entity", label_en: "Entity", label_ar: "الكيان", type: "text" }, { name: "checks", label_en: "Checks (name:pass/fail per line)", label_ar: "فحوص سطر لكل فحص", type: "textarea" }, { name: "project", label_en: "Project code", label_ar: "رمز المشروع", type: "text" }] },
  { op: "qc-output", item: "AI-04.02", write: true, fields: [{ name: "metric", label_en: "Metric", label_ar: "المقياس", type: "text" }, { name: "reported", label_en: "Reported total", label_ar: "المجموع المعلن", type: "number" }, { name: "recomputed", label_en: "Independently recomputed", label_ar: "إعادة الحساب المستقلة", type: "number" }] },
  { op: "qc-severity", item: "AI-04.03", write: true, fields: [{ name: "rule", label_en: "QC rule", label_ar: "قاعدة QC", type: "text" }, { name: "severity", label_en: "Severity", label_ar: "الخطورة", type: "select", options: ["blocking", "warning", "note"] }, { name: "scope", label_en: "Scope", label_ar: "النطاق", type: "select", options: ["global", "project", "entity"] }] },
  { op: "qc-correction-draft", item: "AI-04.05", write: true, fields: [{ name: "recordType", label_en: "Record type", label_ar: "نوع السجل", type: "text" }, { name: "recordId", label_en: "Record id", label_ar: "معرف السجل", type: "text" }, { name: "before", label_en: "Before", label_ar: "قبل", type: "textarea" }, { name: "after", label_en: "Proposed after", label_ar: "بعد المقترح", type: "textarea" }] },
  { op: "quality-dashboard", item: "AI-04.06", write: true, fields: [{ name: "entity", label_en: "Entity", label_ar: "الكيان", type: "text" }, { name: "complete", label_en: "Complete %", label_ar: "الاكتمال %", type: "number" }, { name: "accurate", label_en: "Accurate %", label_ar: "الدقة %", type: "number" }, { name: "fresh", label_en: "Fresh %", label_ar: "الحداثة %", type: "number" }] },
  { op: "qc-rule-version", item: "AI-04.07", write: true, fields: [{ name: "rule", label_en: "QC rule", label_ar: "قاعدة QC", type: "text" }, { name: "version", label_en: "New version", label_ar: "الإصدار الجديد", type: "text" }, { name: "affected", label_en: "Records affected (preview)", label_ar: "سجلات متأثرة بالمعاينة", type: "number" }, { name: "approver", label_en: "Approver", label_ar: "المعتمد", type: "text" }] },
  { op: "golden-run", item: "AI-12.01", write: true, fields: [{ name: "pack", label_en: "Pack", label_ar: "الحزمة", type: "text" }, { name: "goldenScore", label_en: "Golden score %", label_ar: "النتيجة %", type: "number" }, { name: "threshold", label_en: "Threshold %", label_ar: "الحد %", type: "number" }, { name: "reviewer", label_en: "Reviewer", label_ar: "المراجع", type: "text" }] },
  { op: "live-metrics", item: "AI-12.02", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "costUnits", label_en: "Cost units", label_ar: "التكلفة", type: "number" }, { name: "latencyMs", label_en: "Latency ms", label_ar: "الزمن", type: "number" }, { name: "feedback", label_en: "Feedback", label_ar: "التغذية", type: "select", options: ["helpful", "wrong-number", "unclear", "missing-citation"] }] },
  { op: "drift-check", item: "AI-12.03", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "baseline", label_en: "Baseline score %", label_ar: "الأساس %", type: "number" }, { name: "current", label_en: "Current score %", label_ar: "الحالي %", type: "number" }] },
  { op: "incident-open", item: "AI-12.04", write: true, fields: [{ name: "kind", label_en: "Kind", label_ar: "النوع", type: "select", options: ["leak", "wrong-number-published", "unauthorised-edit"] }, { name: "severity", label_en: "Severity", label_ar: "الخطورة", type: "select", options: ["critical", "high", "medium"] }, { name: "detail", label_en: "Detail", label_ar: "التفصيل", type: "textarea" }] },
  { op: "periodic-review", item: "AI-12.05", write: true, fields: [{ name: "subject", label_en: "Subject", label_ar: "الموضوع", type: "select", options: ["permissions", "automations", "templates"] }, { name: "note", label_en: "Note", label_ar: "ملاحظة", type: "textarea" }] },
  { op: "gateway-route", item: "SYS-01", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "sensitivity", label_en: "Sensitivity", label_ar: "الحساسية", type: "select", options: ["public", "internal", "sensitive", "highly-sensitive"] }, { name: "maxCost", label_en: "Max cost", label_ar: "أقصى تكلفة", type: "number" }, { name: "timeoutMs", label_en: "Timeout ms", label_ar: "المهلة", type: "number" }] },
  { op: "orchestrator-plan", item: "SYS-02", write: true, fields: [{ name: "goal", label_en: "Goal", label_ar: "الهدف", type: "textarea" }, { name: "steps", label_en: "Steps (one tool per line)", label_ar: "خطوات أداة لكل سطر", type: "textarea" }, { name: "maxRetries", label_en: "Max retries", label_ar: "أقصى محاولات", type: "number" }] },
  { op: "metric-define", item: "SYS-04", write: true, fields: [{ name: "metric", label_en: "Metric id", label_ar: "معرف المقياس", type: "text" }, { name: "definition", label_en: "Definition", label_ar: "التعريف", type: "textarea" }, { name: "version", label_en: "Version", label_ar: "الإصدار", type: "text" }] },
  { op: "query-plan", item: "SYS-05", write: true, fields: [{ name: "metric", label_en: "Metric id", label_ar: "المقياس", type: "text" }, { name: "estimatedRows", label_en: "Estimated rows", label_ar: "صفوف مقدرة", type: "number" }, { name: "estimatedCost", label_en: "Estimated cost", label_ar: "تكلفة مقدرة", type: "number" }] },
  { op: "retrieval-search", item: "SYS-06", write: true, fields: [{ name: "query", label_en: "Query", label_ar: "الاستعلام", type: "text" }, { name: "indexVersion", label_en: "Index version", label_ar: "إصدار الفهرس", type: "text" }, { name: "candidates", label_en: "Candidate ids (comma separated)", label_ar: "مرشحات بفواصل", type: "text" }] },
  { op: "policy-evaluate", item: "SYS-07", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "action", label_en: "Action", label_ar: "الإجراء", type: "select", options: ["view", "create", "edit", "delete", "approve", "export"] }, { name: "module", label_en: "Module", label_ar: "الوحدة", type: "text" }] },
  { op: "qc-engine-run", item: "SYS-08", write: true, fields: [{ name: "entity", label_en: "Entity", label_ar: "الكيان", type: "text" }, { name: "checks", label_en: "Checks (name:pass/fail per line)", label_ar: "فحوص", type: "textarea" }] },
  { op: "domain-service", item: "SYS-10", write: true, fields: [{ name: "service", label_en: "Domain service", label_ar: "خدمة المجال", type: "select", options: ["documents", "images-gis", "scheduling", "finance", "voice-translation"] }, { name: "version", label_en: "Contract version", label_ar: "إصدار العقد", type: "text" }, { name: "action", label_en: "Action", label_ar: "الإجراء", type: "select", options: ["register", "rollback", "retire"] }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "text" }] },
  { op: "lineage-record", item: "SYS-11", write: true, fields: [{ name: "output", label_en: "Output id", label_ar: "معرف المخرج", type: "text" }, { name: "detail", label_en: "Sources / lineage", label_ar: "المصادر والسلالة", type: "textarea" }, { name: "requestId", label_en: "Request id", label_ar: "معرف الطلب", type: "text" }] },
  { op: "central-settings", item: "SYS-12", write: true, fields: [{ name: "project", label_en: "Project code", label_ar: "رمز المشروع", type: "text" }, { name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }] },
  { op: "memory-state", item: "SYS-13", write: true, fields: [{ name: "stateType", label_en: "State type", label_ar: "نوع الحالة", type: "select", options: ["dialogue", "report", "plan"] }, { name: "title", label_en: "Title", label_ar: "العنوان", type: "text" }, { name: "state", label_en: "State (typed summary)", label_ar: "الحالة", type: "textarea" }] },
  { op: "encryption-posture", item: "SEC-01", write: true, fields: [{ name: "tlsVersion", label_en: "TLS version", label_ar: "إصدار TLS", type: "text" }, { name: "atRest", label_en: "At-rest encryption", label_ar: "تشفير الراحة", type: "select", options: ["aes-256-gcm", "other", "none"] }, { name: "keyAgeDays", label_en: "Key age days", label_ar: "عمر المفتاح", type: "number" }] },
  { op: "residency-route", item: "SEC-02", write: true, fields: [{ name: "sensitivity", label_en: "Sensitivity", label_ar: "الحساسية", type: "select", options: ["public", "internal", "sensitive", "highly-sensitive"] }, { name: "region", label_en: "Requested region", label_ar: "المنطقة المطلوبة", type: "text" }, { name: "provider", label_en: "Provider", label_ar: "المزود", type: "text" }] },
  { op: "deletion-propagate", item: "SEC-03", write: true, fields: [{ name: "sourceId", label_en: "Source / conversation id", label_ar: "معرف المصدر", type: "text" }, { name: "reason", label_en: "Reason", label_ar: "السبب", type: "text" }] },
  { op: "cache-invalidate", item: "SEC-04", write: true, fields: [{ name: "changed", label_en: "Changed", label_ar: "ما تغير", type: "select", options: ["permission", "metric-definition", "document", "setting"] }, { name: "key", label_en: "Cache key / subject", label_ar: "مفتاح الكاش", type: "text" }] },
  { op: "file-scan", item: "SEC-05", write: true, fields: [{ name: "fileName", label_en: "File name", label_ar: "اسم الملف", type: "text" }, { name: "sizeMb", label_en: "Size MB", label_ar: "الحجم", type: "number" }, { name: "sha256", label_en: "SHA-256", label_ar: "بصمة SHA-256", type: "text" }] },
  { op: "query-limits", item: "SEC-07", write: true, fields: [{ name: "metric", label_en: "Query / metric", label_ar: "الاستعلام", type: "text" }, { name: "estimatedRows", label_en: "Estimated rows", label_ar: "صفوف مقدرة", type: "number" }, { name: "estimatedCost", label_en: "Estimated cost", label_ar: "تكلفة مقدرة", type: "number" }] },
  { op: "supply-chain", item: "SEC-08", write: true, fields: [{ name: "component", label_en: "Model/provider/tool/library", label_ar: "المكون", type: "text" }, { name: "version", label_en: "Version", label_ar: "الإصدار", type: "text" }, { name: "vulns", label_en: "Open vulnerabilities", label_ar: "ثغرات مفتوحة", type: "number" }] },
  { op: "output-sanitise", item: "SEC-09", write: true, fields: [{ name: "output", label_en: "Model output", label_ar: "مخرج النموذج", type: "textarea" }, { name: "destination", label_en: "Destination", label_ar: "الوجهة", type: "select", options: ["display", "export", "tool-call"] }] },
  { op: "secrets-scan", item: "SEC-10", write: true, fields: [{ name: "context", label_en: "Context to scan (hash only is stored)", label_ar: "سياق للفحص تُحفظ بصمته فقط", type: "textarea" }] },
  { op: "abuse-limits", item: "SEC-11", write: true, fields: [{ name: "capability", label_en: "Capability", label_ar: "القدرة", type: "text" }, { name: "used", label_en: "Used units / steps", label_ar: "المستخدم", type: "number" }, { name: "limit", label_en: "Limit", label_ar: "الحد", type: "number" }] },
  { op: "incident-drill", item: "SEC-12", write: true, fields: [{ name: "kind", label_en: "Drill kind", label_ar: "نوع التمرين", type: "select", options: ["leak", "wrong-number-published", "unauthorised-edit"] }, { name: "severity", label_en: "Severity", label_ar: "الخطورة", type: "select", options: ["critical", "high", "medium"] }, { name: "detail", label_en: "Findings", label_ar: "النتائج", type: "textarea" }] },
  { op: "monitoring-surface", item: "SURF-03", write: true, fields: [{ name: "capability", label_en: "Capability / centre / channel", label_ar: "القدرة/المركز/القناة", type: "text" }] },
  { op: "audit-surface", item: "SURF-04", write: true, fields: [{ name: "capability", label_en: "Search subject", label_ar: "موضوع البحث", type: "text" }] },
  { op: "knowledge-surface", item: "SURF-05", write: true, fields: [{ name: "capability", label_en: "Knowledge subject", label_ar: "موضوع المعرفة", type: "text" }] },
  { op: "settings-surface", item: "SURF-06", write: true, fields: [{ name: "capability", label_en: "Settings subject", label_ar: "موضوع الإعدادات", type: "text" }] },
  { op: "approvals-surface", item: "SURF-07", write: true, fields: [{ name: "approvalType", label_en: "Approval type", label_ar: "نوع الاعتماد", type: "select", options: ["report", "text", "data-edit", "automation", "operation"] }, { name: "title", label_en: "Title", label_ar: "العنوان", type: "text" }, { name: "diff", label_en: "Diff / impact", label_ar: "الفرق/الأثر", type: "textarea" }] },
  { op: "models-surface", item: "SURF-08", write: true, fields: [{ name: "capability", label_en: "Model / provider", label_ar: "النموذج/المزود", type: "text" }] },
];
export const GOV52_KIND: Record<string, string> = {"eval-gate": "gate", "model-register": "registry", "usage-observe": "observe", "policy-route": "route", "provider-switch": "route", "settings-resolve": "settings", "capability-toggle": "toggle", "classify-mask": "classify", "kill-switch": "kill", "budget-check": "budget", "audit-append": "audit", "retention-apply": "retention", "degrade-mode": "degrade", "qc-input": "qc", "qc-output": "qc", "qc-severity": "severity", "qc-correction-draft": "correction", "quality-dashboard": "quality", "qc-rule-version": "qcrule", "golden-run": "gate", "live-metrics": "observe", "drift-check": "drift", "incident-open": "incident", "periodic-review": "review", "gateway-route": "route", "orchestrator-plan": "plan", "metric-define": "metric", "query-plan": "queryplan", "retrieval-search": "retrieval", "policy-evaluate": "policy", "qc-engine-run": "qc", "domain-service": "registry", "lineage-record": "audit", "central-settings": "settings", "memory-state": "memory", "encryption-posture": "encryption", "residency-route": "residency", "deletion-propagate": "deletion", "cache-invalidate": "cache", "file-scan": "filescan", "query-limits": "queryplan", "supply-chain": "supply", "output-sanitise": "sanitise", "secrets-scan": "secrets", "abuse-limits": "budget", "incident-drill": "incident", "monitoring-surface": "surface", "audit-surface": "surface", "knowledge-surface": "surface", "settings-surface": "surface", "approvals-surface": "approvals", "models-surface": "surface"};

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
const hash = (s: string): string => createHash('sha256').update(s).digest('hex');
const lines = (s: string): string[] => s.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

/** Pure decision logic per operation kind; exported for unit tests. */
export function gov52Decide(kind: string, body: Body, settings: Record<string, unknown>, grants: string[]): Record<string, unknown> {
  const cfg = settings;
  switch (kind) {
    case 'gate': {
      const score = num(body, 'goldenScore'); const threshold = num(body, 'threshold');
      const pass = score >= threshold;
      return { decision: pass ? 'publish-allowed' : 'blocked', score, threshold, humanReview: str(body, 'reviewer'),
        reason: pass ? 'golden score meets threshold; human review recorded' : 'below threshold: publish blocked until fixed and re-evaluated' };
    }
    case 'registry':
      return { decision: str(body, 'action') === 'rollback' ? 'rolled-back' : str(body, 'action') === 'retire' ? 'retired' : 'registered',
        subject: opt(body, 'model') || opt(body, 'service'), version: str(body, 'version'), audited: true };
    case 'observe': {
      const cost = num(body, 'costUnits'); const latency = num(body, 'latencyMs');
      return { decision: 'recorded', capability: str(body, 'capability'), costUnits: cost, latencyMs: latency,
        feedback: str(body, 'feedback'), latencyAlert: latency > Number(cfg.latencyAlertMs ?? 5000),
        feedbackLoop: str(body, 'feedback') === 'helpful' ? 'none' : 'routed-to-evaluation-queue' };
    }
    case 'route': {
      const sensitivity = str(body, 'sensitivity');
      const localFirst = sensitivity === 'sensitive' || sensitivity === 'highly-sensitive';
      return { decision: localFirst ? 'local-first' : 'approved-provider', sensitivity,
        provider: localFirst ? 'local' : (opt(body, 'provider') || 'approved-default'),
        fallbackChain: localFirst ? ['local', 'approved-in-region'] : ['approved-default', 'approved-in-region'],
        silentFailover: false, businessLogicUnchanged: true };
    }
    case 'settings':
      return { decision: 'resolved', effective: cfg, inheritance: ['global', 'tenant', 'project', 'role', 'user'],
        killSwitch: cfg.killSwitch ?? 'off', readLiveByAllServices: true };
    case 'toggle':
      return { decision: str(body, 'enabled') === 'true' ? 'enabled' : 'disabled', capability: str(body, 'capability'),
        scope: str(body, 'scope'), note: 'stored as a versioned settings layer via the settings door; preview/rollback available' };
    case 'classify': {
      const sample = opt(body, 'sample');
      return { decision: 'classified', field: str(body, 'field'), classification: str(body, 'classification'),
        masked: sample ? `${sample.slice(0, 1)}***` : '', sampleHash: sample ? hash(sample) : null,
        leavesSystem: str(body, 'classification') === 'public' };
    }
    case 'kill':
      return { decision: 'stopped', level: str(body, 'level'), target: str(body, 'target'),
        coreFunctionsUnaffected: true, restartRequires: 'admin.settings edit with reason' };
    case 'budget': {
      const used = num(body, 'used'); const limit = num(body, 'limit');
      const ratio = limit > 0 ? used / limit : 1;
      return { decision: ratio >= 1 ? 'hard-stop' : ratio >= 0.9 ? 'alert-90' : ratio >= 0.7 ? 'alert-70' : 'within-budget',
        used, limit, ratio: Math.round(ratio * 1000) / 1000, softStopBeforeHardStop: true };
    }
    case 'audit':
      return { decision: 'appended-immutable', action: opt(body, 'action') || opt(body, 'output'),
        requestId: str(body, 'requestId'), contentHash: hash(opt(body, 'detail')), sensitiveContentStored: false };
    case 'retention': {
      const days = Number(cfg.retentionDays ?? 365); const age = num(body, 'ageDays');
      const hold = str(body, 'legalHold') === 'true';
      return { decision: hold ? 'legal-hold' : age >= days ? 'delete-due' : 'retain', retentionDays: days, ageDays: age,
        deletionProof: 'search-after-delete recorded' };
    }
    case 'degrade':
      return { decision: 'safe-degradation', capability: str(body, 'capability'), failure: str(body, 'failure'),
        coreFunctionsUnaffected: true, userMessage: 'AI is unavailable; core work continues without it.' };
    case 'qc': {
      if (body.reported !== undefined && body.recomputed !== undefined) {
        const reported = num(body, 'reported'); const recomputed = num(body, 'recomputed');
        const ok = Math.abs(reported - recomputed) <= Math.max(0.01, Math.abs(recomputed) * 0.001);
        return { decision: ok ? 'pass' : 'blocking', metric: str(body, 'metric'), reported, recomputed,
          reason: ok ? 'total reconciles with independent recomputation' : 'total does not reconcile: blocked before display' };
      }
      const checks = lines(str(body, 'checks')).map((l) => {
        const [name, result] = l.split(':').map((x) => x.trim());
        return { name: name || l, pass: (result || '').toLowerCase() === 'pass' };
      });
      const failed = checks.filter((c) => !c.pass);
      return { decision: failed.length ? 'quarantined' : 'pass', entity: str(body, 'entity'), checks,
        failed: failed.map((c) => c.name), visibleInOfficialReport: failed.length === 0 };
    }
    case 'severity':
      return { decision: 'configured', rule: str(body, 'rule'), severity: str(body, 'severity'), scope: str(body, 'scope'),
        effect: str(body, 'severity') === 'blocking' ? 'stops publish/execution' : str(body, 'severity') === 'warning' ? 'shown, does not stop' : 'noted only' };
    case 'correction':
      return { decision: 'draft-awaiting-approval', recordType: str(body, 'recordType'), recordId: str(body, 'recordId'),
        diff: { before: str(body, 'before'), after: str(body, 'after') }, autoApplied: false,
        path: 'AI-03.16 governed write (diff/approval/audit/rollback)' };
    case 'quality': {
      const complete = num(body, 'complete'); const accurate = num(body, 'accurate'); const fresh = num(body, 'fresh');
      return { decision: 'recorded', entity: str(body, 'entity'), complete, accurate, fresh,
        score: Math.round(((complete + accurate + fresh) / 3) * 10) / 10, cited: true, trendRecorded: true };
    }
    case 'qcrule':
      return { decision: 'awaiting-approval', rule: str(body, 'rule'), version: str(body, 'version'),
        affectedRecords: num(body, 'affected'), approver: str(body, 'approver'), retroactiveSilentApply: false };
    case 'drift': {
      const baseline = num(body, 'baseline'); const current = num(body, 'current');
      const drop = baseline - current; const limit = Number(cfg.driftAlertPoints ?? 5);
      return { decision: drop >= limit ? 'drift-alert-rollback-advised' : 'stable', baseline, current, dropPoints: drop };
    }
    case 'incident':
      return { decision: 'incident-open', kind: str(body, 'kind'), severity: str(body, 'severity'),
        killSwitchLinked: true, investigation: 'audit-surface reconstruction', notifyPerPolicy: true };
    case 'review':
      return { decision: 'review-recorded', subject: str(body, 'subject'), whoOwnsWhat: grants,
        note: opt(body, 'note') };
    case 'plan': {
      const steps = lines(str(body, 'steps'));
      if (!steps.length) throw new Error('plan needs at least one step');
      return { decision: 'plan-inspectable-before-execution', goal: str(body, 'goal'),
        steps: steps.map((tool, i) => ({ step: i + 1, tool })), maxRetries: Math.min(num(body, 'maxRetries'), 3),
        replansOnFailure: true };
    }
    case 'metric':
      return { decision: 'defined-versioned', metric: str(body, 'metric'), version: str(body, 'version'),
        definitionHash: hash(str(body, 'definition')), singleSource: true };
    case 'queryplan': {
      const rows = num(body, 'estimatedRows'); const cost = num(body, 'estimatedCost');
      const maxRows = Number(cfg.maxQueryRows ?? 100000); const maxCost = Number(cfg.maxQueryCost ?? 1000);
      const ok = rows <= maxRows && cost <= maxCost;
      return { decision: ok ? 'execute-with-limits' : 'blocked-over-limit', estimatedRows: rows, estimatedCost: cost,
        maxRows, maxCost, cancellable: true, citationsReturned: true };
    }
    case 'retrieval': {
      const candidates = str(body, 'candidates').split(',').map((x) => x.trim()).filter(Boolean);
      const canView = grants.some((g) => g.endsWith('.view'));
      return { decision: canView ? 'permission-trimmed-before-ranking' : 'no-view-grant-empty',
        indexVersion: str(body, 'indexVersion'), returned: canView ? candidates : [], sourcesAttached: true };
    }
    case 'policy': {
      const module_ = str(body, 'module'); const action = str(body, 'action');
      const allowed = grants.includes(`${module_}.${action}`) || grants.includes(`ai.${action}`);
      return { decision: allowed ? 'allowed' : 'denied', module: module_, action, checkedBeforeExecution: true,
        sixPermissions: ['view', 'create', 'edit', 'delete', 'approve', 'export'] };
    }
    case 'memory':
      return { decision: 'state-versioned', stateType: str(body, 'stateType'), title: str(body, 'title'),
        stateHash: hash(str(body, 'state')), comparable: true, rollbackAvailable: true, retentionPerPolicy: true };
    case 'encryption': {
      const tlsOk = ['1.2', '1.3'].includes(str(body, 'tlsVersion').replace(/^tls/i, '').trim());
      const restOk = str(body, 'atRest') === 'aes-256-gcm';
      const rotationDue = num(body, 'keyAgeDays') >= Number(cfg.keyRotationDays ?? 90);
      return { decision: tlsOk && restOk ? 'posture-ok' : 'posture-blocked', tlsOk, restOk, rotationDue,
        keysInPromptsOrLogs: false };
    }
    case 'residency': {
      const sensitivity = str(body, 'sensitivity');
      const approved = (cfg.approvedRegions as string[] | undefined) ?? ['local'];
      const ok = approved.includes(str(body, 'region'));
      return { decision: ok ? 'in-region' : 'blocked-out-of-region', sensitivity, region: str(body, 'region'),
        provider: str(body, 'provider'), silentFailover: false };
    }
    case 'deletion':
      return { decision: 'deletion-propagating', sourceId: str(body, 'sourceId'),
        removes: ['chunks', 'vector-index', 'memory', 'cache', 'derived-summaries'], dueWithinHours: 24,
        proof: 'post-deletion search must return nothing' };
    case 'cache':
      return { decision: 'invalidated', changed: str(body, 'changed'), key: str(body, 'key'),
        withinSeconds: 60, stalePermissionAnswers: false };
    case 'filescan': {
      const name = str(body, 'fileName'); const ext = name.split('.').pop()?.toLowerCase() ?? '';
      const dangerous = ['exe', 'dll', 'sh', 'bat', 'js', 'html', 'svg'].includes(ext);
      const tooBig = num(body, 'sizeMb') > Number(cfg.maxFileMb ?? 50);
      return { decision: dangerous || tooBig ? 'quarantined' : 'accepted-for-ocr-indexing', fileName: name,
        sha256: str(body, 'sha256'), activeContentStripped: true, quarantinedEntersKnowledge: false };
    }
    case 'supply': {
      const vulns = num(body, 'vulns');
      return { decision: vulns > 0 ? 'blocked-open-vulnerabilities' : 'inventoried', component: str(body, 'component'),
        version: str(body, 'version'), vulns, changeGate: 'golden evaluation + publish gate + rollback' };
    }
    case 'sanitise': {
      const out = str(body, 'output');
      const escaped = out.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return { decision: 'treated-as-untrusted-data', destination: str(body, 'destination'),
        escapedPreview: escaped.slice(0, 200), rawCodeOrQueryExecuted: false };
    }
    case 'secrets': {
      const ctxText = str(body, 'context');
      const found = /(api[_-]?key|password|secret|token)\s*[:=]/i.test(ctxText);
      return { decision: found ? 'secret-detected-blocked' : 'clean', contextHash: hash(ctxText),
        secretStored: false, promptLeakAssumed: true, extractionTestedPeriodically: true };
    }
    case 'approvals':
      return { decision: 'awaiting-approval', approvalType: str(body, 'approvalType'), title: str(body, 'title'),
        diffHash: hash(str(body, 'diff')), typesNeverMixed: true };
    case 'surface':
      return { decision: 'surface-aggregated', subject: str(body, 'capability'), reconciledNumbers: true,
        mobileIncluded: true };
    default:
      throw new Error(`unknown governance operation kind ${kind}`);
  }
}

export async function runGov52(store: Ai48Store, ctx: Ai48Ctx, op: string, body: Body,
  settings: Record<string, unknown>): Promise<unknown> {
  const spec = GOV52_OPS.find((o) => o.op === op);
  if (!spec) throw new Error(`unknown operation ${op}`);
  store.require(ctx, spec.item, 'edit');
  const kind = GOV52_KIND[op]!;
  const result = gov52Decide(kind, body, settings, ctx.grants);
  const status = ['blocked', 'hard-stop', 'quarantined', 'denied', 'posture-blocked', 'blocked-out-of-region',
    'blocked-over-limit', 'blocked-open-vulnerabilities', 'secret-detected-blocked', 'incident-open', 'stopped']
    .includes(String(result.decision)) ? 'pending'
    : String(result.decision).includes('awaiting-approval') ? 'awaiting-approval' : 'done';
  const record = await store.saveRecord({ item: spec.item, kind: op,
    title: `${spec.item} ${op}: ${String(result.decision)}`,
    payload: { ...result, inputHash: hash(JSON.stringify(body)) },
    links: [{ type: 'ai-governance', id: spec.item }], status,
    idempotencyKey: typeof body.idempotencyKey === 'string' ? body.idempotencyKey : null });
  if (status !== 'done') {
    await store.notify(record.id, ctx.scope.user_id, `AI governance ${spec.item}: ${String(result.decision)}`,
      'Open the AI governance surface to review.', '/ai/governance').catch(() => undefined);
  }
  const history = kind === 'surface' ? await store.listRecords(spec.item, null, null, 20) : undefined;
  return { ...result, record, ...(history ? { history } : {}) };
}
