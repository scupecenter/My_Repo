/**
 * Ask extensions (ask.features.extensions, migrations 3240 + 11986): multi-step plans with
 * checkpoints, compare with cited deltas, report-from-chat, convert-to-task/issue/decision
 * proposal, Arabic telecom glossary, permission-scoped save/share and research dossiers.
 * Every extension is OFF by default and gated in AskService before any of this runs. Pure builders:
 * convert only ever produces a proposal (Ask has no write door; a human confirms in the owning
 * module), and save/share persistence goes through the 3240 door functions in AskService.
 */

export interface GlossaryTerm { term: string; ar: string; en: string; synonyms?: string[] }

export interface AskExtensions {
  multi_step: { enabled: boolean; max_steps: number; pause_after_steps: number; require_confirm_before_write: boolean };
  compare: { enabled: boolean; max_items: number; allow_export: boolean; delta_threshold_pct: number };
  report_from_chat: { enabled: boolean; formats: ("markdown" | "text")[] };
  convert: { enabled: boolean; targets: ("task" | "issue" | "decision")[]; duplicate_check: boolean; default_due_days: number };
  glossary: { enabled: boolean; version: number; custom_terms: GlossaryTerm[] };
  save_share: { enabled: boolean; allow_share: boolean; allow_external_share: boolean; retention_days: number; share_expiry_days: number; max_shares_per_chat: number };
  research: { enabled: boolean; max_subquestions: number; require_sources: boolean; allow_external: boolean; max_sources: number };
  writing: { enabled: boolean; modes: ("draft" | "rewrite" | "summarize" | "translate")[]; max_chars: number };
  voice: { enabled: boolean; input: boolean; output: boolean };
}

/**
 * Ask presence (9939, QAL; visibility unified 9940): where the ONE Ask entry
 * is clearly visible. Every surface defaults ON once Ask itself is on, so Ask
 * is present and understandable in the header, the command palette,
 * contextual bars, Connect, reports, records, tables, centres and mobile; an
 * admin may hide a surface here and only here (no per-centre Ask settings,
 * and no second visibility set in ai.config). `visibility` governs that same
 * single entry, panel and shortcut: show/hide, header position, panel size,
 * the one keyboard shortcut and excluded surfaces. Wide screens: a fixed
 * header entry with a contextual panel, never a floating button over tables,
 * forms or maps; mobile, Connect and field: a restricted navigation entry
 * with a bottom panel.
 */
type AskSurface =
  | "tables" | "forms" | "maps" | "connect" | "field"
  | "reports" | "settings" | "records" | "centres";
interface AskVisibility {
  show: boolean;
  position: "header_start" | "header_end";
  size: "sm" | "md" | "lg";
  shortcut: "ctrl+shift+k" | "ctrl+." | "ctrl+/" | "alt+a" | "none";
  excluded_surfaces: AskSurface[];
}
const ASK_VISIBILITY_DEFAULTS: AskVisibility = {
  show: true, position: "header_end", size: "md",
  shortcut: "ctrl+shift+k", excluded_surfaces: [],
};
const ASK_SURFACES: AskSurface[] = [
  "tables", "forms", "maps", "connect", "field", "reports", "settings", "records", "centres",
];
function normalizeVisibility(raw: unknown): AskVisibility {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const excluded = Array.isArray(g.excluded_surfaces)
    ? [...new Set(g.excluded_surfaces.filter((x): x is AskSurface => ASK_SURFACES.includes(x as AskSurface)))]
    : [];
  return {
    show: typeof g.show === "boolean" ? g.show : ASK_VISIBILITY_DEFAULTS.show,
    position: g.position === "header_start" || g.position === "header_end"
      ? g.position : ASK_VISIBILITY_DEFAULTS.position,
    size: g.size === "sm" || g.size === "md" || g.size === "lg"
      ? g.size : ASK_VISIBILITY_DEFAULTS.size,
    shortcut: g.shortcut === "ctrl+shift+k" || g.shortcut === "ctrl+." || g.shortcut === "ctrl+/"
      || g.shortcut === "alt+a" || g.shortcut === "none"
      ? g.shortcut : ASK_VISIBILITY_DEFAULTS.shortcut,
    excluded_surfaces: excluded,
  };
}

export interface AskExperience {
  header: boolean;
  command_palette: boolean;
  contextual: boolean;
  connect: boolean;
  reports: boolean;
  records: boolean;
  tables: boolean;
  centres: boolean;
  mobile_entry: boolean;
  quick_actions: boolean;
  feedback: boolean;
  visibility: AskVisibility;
}

export const ASK_EXPERIENCE_DEFAULTS: AskExperience = {
  header: true, command_palette: true, contextual: true, connect: true,
  reports: true, records: true, tables: true, centres: true,
  mobile_entry: true, quick_actions: true, feedback: true,
  visibility: { ...ASK_VISIBILITY_DEFAULTS, excluded_surfaces: [] },
};

export function normalizeExperience(raw: unknown): AskExperience {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: AskExperience = {
    ...ASK_EXPERIENCE_DEFAULTS,
    visibility: normalizeVisibility(g.visibility),
  };
  (Object.keys(ASK_EXPERIENCE_DEFAULTS) as (keyof AskExperience)[]).forEach((k) => {
    if (k !== "visibility" && typeof g[k] === "boolean") {
      (out as unknown as Record<string, unknown>)[k] = g[k];
    }
  });
  return out;
}

export const ASK_EXTENSIONS_DEFAULTS: AskExtensions = {
  multi_step: { enabled: false, max_steps: 5, pause_after_steps: 0, require_confirm_before_write: true },
  compare: { enabled: false, max_items: 4, allow_export: true, delta_threshold_pct: 0 },
  report_from_chat: { enabled: false, formats: ["markdown"] },
  convert: { enabled: false, targets: ["task", "issue", "decision"], duplicate_check: true, default_due_days: 7 },
  glossary: { enabled: false, version: 1, custom_terms: [] },
  save_share: { enabled: false, allow_share: false, allow_external_share: false, retention_days: 90, share_expiry_days: 30, max_shares_per_chat: 20 },
  research: { enabled: false, max_subquestions: 5, require_sources: true, allow_external: false, max_sources: 20 },
  writing: { enabled: false, modes: ["draft", "rewrite", "summarize", "translate"], max_chars: 20000 },
  voice: { enabled: false, input: true, output: true },
};

export function normalizeExtensions(raw: unknown): AskExtensions {
  const g = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  const pick = <T extends object>(key: keyof AskExtensions): T => ({ ...ASK_EXTENSIONS_DEFAULTS[key], ...(g[key] ?? {}) }) as T;
  return {
    multi_step: pick("multi_step"), compare: pick("compare"), report_from_chat: pick("report_from_chat"),
    convert: pick("convert"), glossary: pick("glossary"), save_share: pick("save_share"), research: pick("research"),
    writing: pick("writing"), voice: pick("voice"),
  };
}

/** Built-in Arabic telecom glossary; admin custom_terms extend/override it while the extension is on. */
const TELECOM_GLOSSARY: GlossaryTerm[] = [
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
  { term: "CW", ar: "الأعمال المدنية", en: "civil works", synonyms: ["civil works", "الأعمال المدنية"] },
  { term: "TE", ar: "أعمال الاتصالات والمعدات", en: "telecom equipment works", synonyms: ["telecom works"] },
  { term: "HOTO", ar: "التسليم والاستلام", en: "handover / takeover", synonyms: ["handover takeover", "التسليم"] },
  { term: "On-Air", ar: "الموقع في الخدمة على الهواء", en: "site on air / in service", synonyms: ["on air", "في الخدمة"] },
  { term: "grid_power", ar: "طاقة الشبكة الكهربائية", en: "grid power supply", synonyms: ["grid power", "كهرباء الشبكة"] },
  { term: "optical_fiber", ar: "الألياف الضوئية", en: "optical fiber", synonyms: ["optical fibre", "ألياف ضوئية"] },
  { term: "PAT", ar: "اختبار القبول المؤقت", en: "provisional acceptance test", synonyms: ["provisional acceptance"] },
  { term: "FAC", ar: "شهادة القبول النهائي", en: "final acceptance certificate", synonyms: ["final acceptance"] },
  { term: "البرج", ar: "برج الاتصالات", en: "telecom tower" },
  { term: "المولد", ar: "مولّد كهرباء احتياطي", en: "backup generator" },
];

/** Glossary matches inside a question (built-in + custom, synonyms included), longest first, each term once. */
export function glossaryMatches(ext: AskExtensions, text: string): GlossaryTerm[] {
  const all = [...ext.glossary.custom_terms, ...TELECOM_GLOSSARY];
  const seen = new Set<string>(); const out: GlossaryTerm[] = [];
  const hit = (needle: string) => /[\u0600-\u06FF]/.test(needle)
    ? text.includes(needle)
    : new RegExp(`\\b${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text);
  for (const e of [...all].sort((a, b) => b.term.length - a.term.length)) {
    const key = e.term.toLowerCase();
    if (seen.has(key)) continue;
    if (hit(e.term) || (e.synonyms ?? []).some(hit)) { seen.add(key); out.push(e); }
  }
  return out;
}

/** Glossary export (versioned JSON) and import (JSON array or term,ar,en CSV lines); admin settings data. */
export function glossaryExport(ext: AskExtensions): { version: number; terms: GlossaryTerm[] } {
  const custom = new Set(ext.glossary.custom_terms.map((t) => t.term.toLowerCase()));
  return { version: ext.glossary.version, terms: [...ext.glossary.custom_terms, ...TELECOM_GLOSSARY.filter((t) => !custom.has(t.term.toLowerCase()))] };
}

export function parseGlossaryImport(text: string): GlossaryTerm[] {
  const clean = (v: unknown) => String(v ?? "").trim().slice(0, 300);
  let rows: unknown[] = [];
  try {
    const parsed = JSON.parse(text) as unknown;
    rows = Array.isArray(parsed) ? parsed : ((parsed as { terms?: unknown[] }).terms ?? []);
  } catch {
    rows = text.split(/\r?\n/).filter((l) => l.trim()).map((l) => {
      const [term, ar, en] = l.split(",").map((x) => x.trim());
      return { term, ar, en };
    });
  }
  const seen = new Set<string>(); const out: GlossaryTerm[] = [];
  for (const r of rows.slice(0, 500)) {
    const o = (r ?? {}) as Record<string, unknown>;
    const term = clean(o.term).slice(0, 80);
    if (!term || !clean(o.ar) || !clean(o.en) || seen.has(term.toLowerCase())) continue;
    seen.add(term.toLowerCase());
    const synonyms = Array.isArray(o.synonyms) ? o.synonyms.map(clean).filter(Boolean).slice(0, 10) : undefined;
    out.push({ term, ar: clean(o.ar), en: clean(o.en), ...(synonyms?.length ? { synonyms } : {}) });
  }
  return out;
}

/** Split a compound question into ordered steps on explicit separators; capped, never empty. */
export function multiStepPlan(question: string, maxSteps: number): string[] {
  const parts = question
    .split(/(?:;|؛|\band then\b|\bthen\b|ثم|وبعدها|بعد ذلك)/i)
    .map((s) => s.trim().replace(/^[?؟]+$/, "").replace(/([^?؟])[?؟]+$/, "$1").trim())
    .filter((s) => s.length >= 3);
  const steps = parts.length ? parts : [question.trim()];
  return steps.slice(0, Math.max(1, maxSteps));
}

/** Research mode: the question plus deterministic sub-questions a sourced answer must cover. */
export function researchPlan(question: string, maxSubquestions: number, lang: "ar" | "en"): string[] {
  const q = question.trim().replace(/^[?؟]+$/, "").replace(/([^?؟])[?؟]+$/, "$1");
  const subs = lang === "ar"
    ? [`ما الحقائق الموثقة عن: ${q}؟`, `ما الأرقام والحالة الحالية المرتبطة بـ: ${q}؟`, `ما المخاطر أو المشاكل المفتوحة في: ${q}؟`, `ما القرارات أو المهام التالية المتعلقة بـ: ${q}؟`]
    : [`What are the sourced facts about: ${q}?`, `What are the current numbers and status for: ${q}?`, `What open risks or issues relate to: ${q}?`, `What next decisions or tasks relate to: ${q}?`];
  return [question.trim(), ...subs].slice(0, Math.max(1, maxSubquestions));
}

export interface CompareItem {
  label: string;
  fields: Record<string, string | number | boolean | null>;
  entity?: string; id?: string; href?: string;
  sources?: ChatSource[];
}

/**
 * Compare 2+ entities/periods/projects: one row per field, numeric delta vs the first item,
 * a plain reason, and the citation(s) behind each item. Export is markdown for Report Center.
 */
export function compareItems(items: CompareItem[], deltaThresholdPct = 0): {
  labels: string[];
  citations: (ChatSource[])[];
  rows: { field: string; values: (string | null)[]; differs: boolean; delta: (number | null)[]; delta_pct: (number | null)[]; significant: boolean; reason: string }[];
} {
  const fields = [...new Set(items.flatMap((i) => Object.keys(i.fields)))].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  return {
    labels: items.map((i) => i.label),
    citations: items.map((i) => i.sources ?? (i.entity && i.id ? [{ entity: i.entity, id: i.id, display: i.label, href: i.href }] : [])),
    rows: fields.map((field) => {
      const raw = items.map((i) => i.fields[field] ?? null);
      const values = raw.map((v) => (v === null ? null : String(v)));
      const nums = raw.map((v) => (typeof v === "number" ? v : v !== null && v !== "" && !Number.isNaN(Number(v)) ? Number(v) : null));
      const base = nums[0] ?? null;
      const delta = nums.map((n) => (n === null || base === null ? null : Math.round((n - base) * 1000) / 1000));
      const delta_pct = nums.map((n) => (n === null || base === null || base === 0 ? null : Math.round(((n - base) / Math.abs(base)) * 10000) / 100));
      const differs = new Set(values.map((v) => v ?? "")).size > 1;
      const significant = differs && (deltaThresholdPct <= 0 || delta_pct.some((d) => d !== null && Math.abs(d) >= deltaThresholdPct) || delta_pct.every((d) => d === null));
      const reason = !differs ? "same across items"
        : delta.some((d) => d !== null && d !== 0) ? `numeric delta vs ${items[0]?.label ?? 'first item'}`
        : "values differ (non-numeric or missing)";
      return { field, values, differs, delta, delta_pct, significant, reason };
    }),
  };
}

export function compareExport(items: CompareItem[], deltaThresholdPct = 0): string {
  const c = compareItems(items, deltaThresholdPct);
  const head = `| field | ${c.labels.join(" | ")} | delta vs ${c.labels[0]} |`;
  const sep = `| --- | ${c.labels.map(() => "---").join(" | ")} | --- |`;
  const lines = c.rows.map((r) => `| ${r.field} | ${r.values.map((v) => v ?? "—").join(" | ")} | ${r.delta.map((d) => (d === null ? "—" : String(d))).join(", ")} |`);
  const cites = c.citations.flatMap((list, i) => list.map((x) => `- ${c.labels[i]}: ${x.href ? `[${x.display}](${x.href})` : x.display} (${x.entity}:${x.id})`));
  return ["# Ask compare", "", head, sep, ...lines, ...(cites.length ? ["", "## Sources", ...cites] : [])].join("\n");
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
export function convertProposal(input: {
  target: "task" | "issue" | "decision"; question: string; answer: string; sources?: ChatSource[];
  owner_id?: string; due_days?: number; linked_record?: { entity: string; id: string };
  conversation_id?: string; existing_titles?: string[]; now?: Date;
}): {
  target: string; status: "draft"; requires_confirmation: true; title: string; body: string; sources: ChatSource[];
  owner_id: string | null; due_date: string; linked_record: { entity: string; id: string } | null;
  conversation_id: string | null; duplicate_key: string; possible_duplicate: boolean;
} {
  const title = input.question.trim().slice(0, 160) || `${input.target} from Ask`;
  const body = [input.answer.trim(), ...(input.sources?.length ? ["", "Sources:", ...input.sources.map((x) => `- ${x.display} (${x.entity}:${x.id})`)] : [])].join("\n");
  const due = new Date(input.now ?? new Date());
  due.setUTCDate(due.getUTCDate() + Math.min(365, Math.max(0, input.due_days ?? 7)));
  const duplicate_key = `${input.target}:${title.toLowerCase().replace(/\s+/g, " ").trim()}`;
  const possible_duplicate = (input.existing_titles ?? []).some((t) => t.trim().toLowerCase() === title.toLowerCase());
  return {
    target: input.target, status: "draft", requires_confirmation: true, title, body, sources: input.sources ?? [],
    owner_id: input.owner_id ?? null, due_date: due.toISOString().slice(0, 10),
    linked_record: input.linked_record ?? (input.sources?.[0] ? { entity: input.sources[0].entity, id: input.sources[0].id } : null),
    conversation_id: input.conversation_id ?? null, duplicate_key, possible_duplicate,
  };
}

export interface PlanStep { index: number; question: string; kind: "read" | "write"; requires_confirmation: boolean }

const WRITE_STEP = /\b(create|update|delete|approve|reject|assign|close|cancel|send)\b|أنشئ|انشئ|حدّث|حدث|احذف|اعتمد|ارفض|عيّن|عين|أغلق|اغلق|ألغ|الغ|أرسل|ارسل/i;

/** Visible multi-step plan: each step classified read/write; write steps always need human confirmation. */
export function multiStepPlanDetailed(question: string, maxSteps: number, requireConfirmBeforeWrite = true): PlanStep[] {
  return multiStepPlan(question, maxSteps).map((q, index) => {
    const kind = WRITE_STEP.test(q) ? "write" as const : "read" as const;
    return { index, question: q, kind, requires_confirmation: kind === "write" && requireConfirmBeforeWrite };
  });
}

export interface StepResult { step: string; engine?: string; text?: string; sources?: ChatSource[]; unsourced?: boolean; status?: string }

/**
 * Research dossier from executed steps: cited sources (deduped, capped), gaps (unsourced steps),
 * contradictions (same field named with different numbers across steps is left to the reader: steps
 * whose texts disagree on a number are listed), confidence and explicit limits. Internal sources
 * only unless allow_external is on -- and even then no external fetch happens here; the dossier
 * states that plainly instead of inventing external citations.
 */
export function researchDossier(input: {
  question: string; results: StepResult[]; maxSources: number; allowExternal: boolean; lang: "ar" | "en";
}): {
  question: string; sections: { step: string; text: string; sources: ChatSource[]; unsourced: boolean }[];
  sources: ChatSource[]; gaps: string[]; contradictions: string[]; confidence: number;
  external_sources: ChatSource[]; limits: string[];
} {
  const seen = new Set<string>(); const sources: ChatSource[] = [];
  for (const r of input.results) for (const x of r.sources ?? []) {
    const k = `${x.entity}:${x.id}`;
    if (!seen.has(k) && sources.length < Math.max(1, input.maxSources)) { seen.add(k); sources.push(x); }
  }
  const gaps = input.results.filter((r) => r.unsourced || !(r.sources?.length)).map((r) => r.step);
  const numbers = new Map<string, Set<string>>();
  for (const r of input.results) {
    const text = r.text ?? "";
    for (const m of text.matchAll(/[A-Za-z\u0600-\u06FF_]{3,}/g)) {
      const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
      const near = /^(?:[^0-9A-Za-z\u0600-\u06FF_][^0-9]{0,11})?(\d+(?:\.\d+)?)/.exec(rest);
      if (!near) continue;
      const key = m[0].toLowerCase();
      const set = numbers.get(key) ?? new Set<string>();
      set.add(near[1] ?? ''); numbers.set(key, set);
    }
  }
  const contradictions = [...numbers.entries()].filter(([, v]) => v.size > 1).map(([k, v]) => `${k}: ${[...v].join(" vs ")}`);
  const sourced = input.results.length - gaps.length;
  return {
    question: input.question,
    sections: input.results.map((r) => ({ step: r.step, text: r.text ?? "", sources: r.sources ?? [], unsourced: Boolean(r.unsourced || !(r.sources?.length)) })),
    sources, gaps, contradictions,
    confidence: input.results.length ? Math.round((sourced / input.results.length) * 100) / 100 : 0,
    external_sources: [],
    limits: [
      input.lang === "ar" ? "المصادر داخلية فقط ضمن صلاحياتك (RLS)." : "Internal sources only, within your permissions (RLS).",
      input.allowExternal
        ? (input.lang === "ar" ? "المصادر الخارجية مسموحة بالإعدادات لكن لم تُجلب في هذا الملف." : "External sources are allowed by settings but none were fetched for this dossier.")
        : (input.lang === "ar" ? "المصادر الخارجية مغلقة بالإعدادات." : "External sources are off in settings."),
      ...(gaps.length ? [input.lang === "ar" ? `${gaps.length} خطوة بلا مصدر.` : `${gaps.length} step(s) without a source.`] : []),
    ],
  };
}
