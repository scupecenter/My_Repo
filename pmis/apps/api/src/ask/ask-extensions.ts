/**
 * Ask extensions (ask.features.extensions, migration 3240): multi-step, compare, report-from-chat,
 * convert-to-task/issue/decision proposal, Arabic telecom glossary, save/share and research mode.
 * Every extension is OFF by default and gated in AskService before any of this runs. Pure builders:
 * convert only ever produces a proposal (Ask has no write door; a human confirms in the owning
 * module), and save/share persistence goes through the 3240 door functions in AskService.
 */

export interface AskExtensions {
  multi_step: { enabled: boolean; max_steps: number };
  compare: { enabled: boolean; max_items: number };
  report_from_chat: { enabled: boolean; formats: ("markdown" | "text")[] };
  convert: { enabled: boolean; targets: ("task" | "issue" | "decision")[] };
  glossary: { enabled: boolean; custom_terms: { term: string; ar: string; en: string }[] };
  save_share: { enabled: boolean; allow_share: boolean; retention_days: number };
  research: { enabled: boolean; max_subquestions: number; require_sources: boolean };
}

export const ASK_EXTENSIONS_DEFAULTS: AskExtensions = {
  multi_step: { enabled: false, max_steps: 5 },
  compare: { enabled: false, max_items: 4 },
  report_from_chat: { enabled: false, formats: ["markdown"] },
  convert: { enabled: false, targets: ["task", "issue", "decision"] },
  glossary: { enabled: false, custom_terms: [] },
  save_share: { enabled: false, allow_share: false, retention_days: 90 },
  research: { enabled: false, max_subquestions: 5, require_sources: true },
};

export function normalizeExtensions(raw: unknown): AskExtensions {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = <T extends object>(key: keyof AskExtensions): T => ({ ...ASK_EXTENSIONS_DEFAULTS[key], ...(g[key] ?? {}) }) as T;
  return {
    multi_step: pick("multi_step"), compare: pick("compare"), report_from_chat: pick("report_from_chat"),
    convert: pick("convert"), glossary: pick("glossary"), save_share: pick("save_share"), research: pick("research"),
  };
}

/** Built-in Arabic telecom glossary; admin custom_terms extend/override it while the extension is on. */
export const TELECOM_GLOSSARY: { term: string; ar: string; en: string }[] = [
  { term: "BTS", ar: "محطة قاعدة للإرسال والاستقبال", en: "base transceiver station" },
  { term: "RAN", ar: "شبكة النفاذ الراديوي", en: "radio access network" },
  { term: "VSWR", ar: "نسبة الموجة الواقفة للجهد", en: "voltage standing wave ratio" },
  { term: "feeder", ar: "كابل التغذية بين الراديو والهوائي", en: "feeder cable between radio and antenna" },
  { term: "sector", ar: "قطاع تغطية من الهوائي", en: "antenna coverage sector" },
  { term: "handover", ar: "تسليم المكالمة بين الخلايا", en: "handover between cells" },
  { term: "backhaul", ar: "الوصلة الخلفية من الموقع إلى الشبكة الأساسية", en: "backhaul link to the core network" },
  { term: "fiber", ar: "ألياف ضوئية", en: "optical fiber" },
  { term: "tower", ar: "برج الاتصالات", en: "telecom tower" },
  { term: "generator", ar: "مولّد كهرباء احتياطي", en: "backup generator" },
  { term: "rectifier", ar: "مقوّم التيار لشحن البطاريات", en: "rectifier / battery charger" },
  { term: "snag", ar: "ملاحظة عيب تحتاج معالجة قبل القبول", en: "snag / defect to clear before acceptance" },
  { term: "acceptance", ar: "قبول الموقع بعد الفحص", en: "site acceptance after inspection" },
  { term: "commissioning", ar: "تشغيل واختبار المعدات", en: "commissioning and testing" },
  { term: "الموقع", ar: "موقع برج أو محطة اتصالات", en: "telecom site" },
  { term: "الهوائي", ar: "هوائي الإرسال والاستقبال", en: "antenna" },
  { term: "التغطية", ar: "منطقة خدمة الشبكة", en: "network coverage" },
  { term: "الألياف", ar: "ألياف ضوئية", en: "optical fiber" },
];

/** Glossary matches inside a question (built-in + custom), longest term first, each term once. */
export function glossaryMatches(ext: AskExtensions, text: string): { term: string; ar: string; en: string }[] {
  const all = [...ext.glossary.custom_terms, ...TELECOM_GLOSSARY];
  const seen = new Set<string>(); const out: { term: string; ar: string; en: string }[] = [];
  for (const e of [...all].sort((a, b) => b.term.length - a.term.length)) {
    const key = e.term.toLowerCase();
    if (seen.has(key)) continue;
    const hit = /[؀-ۿ]/.test(e.term) ? text.includes(e.term) : new RegExp(`\\b${e.term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
    if (hit) { seen.add(key); out.push(e); }
  }
  return out;
}

/** Split a compound question into ordered steps on explicit separators; capped, never empty. */
export function multiStepPlan(question: string, maxSteps: number): string[] {
  const parts = question
    .split(/\s*(?:;|؛|\band then\b|\bthen\b|ثم|وبعدها|بعد ذلك)\s*/i)
    .map((s) => s.trim().replace(/[?؟]+$/, "").trim())
    .filter((s) => s.length >= 3);
  const steps = parts.length ? parts : [question.trim()];
  return steps.slice(0, Math.max(1, maxSteps));
}

/** Research mode: the question plus deterministic sub-questions a sourced answer must cover. */
export function researchPlan(question: string, maxSubquestions: number, lang: "ar" | "en"): string[] {
  const q = question.trim().replace(/[?؟]+$/, "");
  const subs = lang === "ar"
    ? [`ما الحقائق الموثقة عن: ${q}؟`, `ما الأرقام والحالة الحالية المرتبطة بـ: ${q}؟`, `ما المخاطر أو المشاكل المفتوحة في: ${q}؟`, `ما القرارات أو المهام التالية المتعلقة بـ: ${q}؟`]
    : [`What are the sourced facts about: ${q}?`, `What are the current numbers and status for: ${q}?`, `What open risks or issues relate to: ${q}?`, `What next decisions or tasks relate to: ${q}?`];
  return [question.trim(), ...subs].slice(0, Math.max(1, maxSubquestions));
}

export interface CompareItem { label: string; fields: Record<string, string | number | boolean | null> }

/** Compare: one row per field across items, flagging rows whose values differ. */
export function compareItems(items: CompareItem[]): { labels: string[]; rows: { field: string; values: (string | null)[]; differs: boolean }[] } {
  const fields = [...new Set(items.flatMap((i) => Object.keys(i.fields)))].sort();
  return {
    labels: items.map((i) => i.label),
    rows: fields.map((field) => {
      const values = items.map((i) => (i.fields[field] === undefined || i.fields[field] === null ? null : String(i.fields[field])));
      return { field, values, differs: new Set(values.map((v) => v ?? "")).size > 1 };
    }),
  };
}

export interface ChatSource { entity: string; id: string; display: string; href?: string }

/** Report-from-chat: a titled markdown/text report carrying the question, answer and cited sources. */
export function reportFromChat(input: { title?: string; question: string; answer: string; sources?: ChatSource[]; format: "markdown" | "text" }): string {
  const title = (input.title?.trim() || input.question.trim().slice(0, 120)) || "Ask report";
  const sources = input.sources ?? [];
  if (input.format === "text") {
    return [title, "", `Question: ${input.question}`, "", input.answer, ...(sources.length ? ["", "Sources:", ...sources.map((s) => `- ${s.display}${s.href ? ` (${s.href})` : ""}`)] : [])].join("\n");
  }
  return [`# ${title}`, "", `**Question:** ${input.question}`, "", input.answer, ...(sources.length ? ["", "## Sources", ...sources.map((s) => `- ${s.href ? `[${s.display}](${s.href})` : s.display} (${s.entity}:${s.id})`)] : [])].join("\n");
}

/** Convert-to proposal: a draft for the owning module; never a write, always human-confirmed there. */
export function convertProposal(input: { target: "task" | "issue" | "decision"; question: string; answer: string; sources?: ChatSource[] }): {
  target: string; status: "draft"; requires_confirmation: true; title: string; body: string; sources: ChatSource[];
} {
  const title = input.question.trim().slice(0, 160) || `${input.target} from Ask`;
  const body = [input.answer.trim(), ...(input.sources?.length ? ["", "Sources:", ...input.sources.map((s) => `- ${s.display} (${s.entity}:${s.id})`)] : [])].join("\n");
  return { target: input.target, status: "draft", requires_confirmation: true, title, body, sources: input.sources ?? [] };
}
