/**
 * Settings-defaults review (PMO8-20261214-06): every PMO setting that ships
 * off by default is classified once. Safe read-only/reporting sections are
 * recommended on; enforcement, AI, external-portal and kill-switch sections
 * stay off until an admin explicitly activates them, and turning one on
 * without a recorded admin activation is an error. Unknown sections are
 * flagged for review instead of silently inheriting a default. Pure rules.
 */
export type DefaultVerdict = "safe_on" | "admin_activation" | "keep_off";

export const SETTINGS_DEFAULT_REVIEW: Record<string, { verdict: DefaultVerdict; reason_en: string; reason_ar: string }> = {
  portfolios: { verdict: "safe_on", reason_en: "portfolios group projects directly by default; no programme layer", reason_ar: "المحافظ تجمع المشاريع مباشرة افتراضيًا دون طبقة برنامج" },
  programmes: { verdict: "safe_on", reason_en: "register and rollup reporting only", reason_ar: "سجل وتقارير تجميع فقط" },
  dependencies: { verdict: "safe_on", reason_en: "read-only board", reason_ar: "لوحة قراءة فقط" },
  roadmap: { verdict: "safe_on", reason_en: "read-only roadmap", reason_ar: "خارطة طريق للقراءة فقط" },
  benefits: { verdict: "safe_on", reason_en: "benefits rollup reporting only", reason_ar: "تقارير تجميع المنافع فقط" },
  comments: { verdict: "safe_on", reason_en: "in-app comments, permission gated", reason_ar: "تعليقات داخلية بصلاحيات" },
  stakeholders: { verdict: "safe_on", reason_en: "register only", reason_ar: "سجل فقط" },
  capacity: { verdict: "safe_on", reason_en: "heatmap reporting only", reason_ar: "تقارير خريطة حرارية فقط" },
  change_control: { verdict: "admin_activation", reason_en: "enforcement blocks work; admin decides", reason_ar: "الإنفاذ يوقف العمل؛ قرار المسؤول" },
  monte_carlo: { verdict: "admin_activation", reason_en: "compute cost; admin decides", reason_ar: "كلفة حساب؛ قرار المسؤول" },
  optimization: { verdict: "admin_activation", reason_en: "proposes changes; admin decides", reason_ar: "يقترح تغييرات؛ قرار المسؤول" },
  ai: { verdict: "admin_activation", reason_en: "AI assistance; admin decides, never auto-approves", reason_ar: "مساعدة ذكاء اصطناعي؛ قرار المسؤول ولا اعتماد تلقائي" },
  audit: { verdict: "admin_activation", reason_en: "packages may leave the system; admin decides", reason_ar: "قد تغادر الحزم النظام؛ قرار المسؤول" },
  documents: { verdict: "admin_activation", reason_en: "controlled documents; admin decides", reason_ar: "مستندات مضبوطة؛ قرار المسؤول" },
  portal: { verdict: "keep_off", reason_en: "external executive access stays off until explicitly granted", reason_ar: "وصول تنفيذي خارجي يبقى معطلًا حتى منح صريح" },
  lessons: { verdict: "admin_activation", reason_en: "mandatory lessons gate work; admin decides", reason_ar: "الدروس الإلزامية بوابة عمل؛ قرار المسؤول" },
};

export interface SettingsAudit {
  safe_on_but_off: string[];
  on_without_admin_activation: string[];
  unknown_sections: string[];
  reviewed: number;
}

/** Audit current section switches against the reviewed defaults. */
export function auditSettingsDefaults(
  sections: Record<string, boolean>,
  adminActivated: string[] = [],
): SettingsAudit {
  const safeOnButOff: string[] = [];
  const onWithout: string[] = [];
  const unknown: string[] = [];
  for (const [section, on] of Object.entries(sections)) {
    const review = SETTINGS_DEFAULT_REVIEW[section];
    if (!review) { unknown.push(section); continue; }
    if (review.verdict === "safe_on" && !on) safeOnButOff.push(section);
    if (review.verdict !== "safe_on" && on && !adminActivated.includes(section)) onWithout.push(section);
  }
  return {
    safe_on_but_off: safeOnButOff.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    on_without_admin_activation: onWithout.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    unknown_sections: unknown.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    reviewed: Object.keys(sections).length,
  };
}

/** Hard errors only: a guarded section on without recorded admin activation,
 *  or an unreviewed section. Safe sections left off are a warning, not an error. */
export function settingsDefaultErrors(
  sections: Record<string, boolean>,
  adminActivated: string[] = [],
): string[] {
  const audit = auditSettingsDefaults(sections, adminActivated);
  return [
    ...audit.on_without_admin_activation.map((s) => `on_without_admin_activation:${s}`),
    ...audit.unknown_sections.map((s) => `unreviewed_section:${s}`),
  ];
}
