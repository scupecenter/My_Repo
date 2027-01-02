/**
 * Board pack (migration 11619, P1 point 19): one assembled pack over the Report
 * Center catalogue — never a second report engine. A pack is an ordered set of
 * sections, each section naming an existing ready report by key (the metrics
 * dictionary, the site portfolio, risks, finance) plus the narrative slots a
 * board needs (decisions asked, exceptions, outlook). Settings are full and off
 * by default; section titles are bilingual. A section whose report the caller
 * may not view is reported missing, never silently dropped.
 */

export interface BoardPackSettings {
  enabled: boolean;
  max_sections: number;
  require_decisions_section: boolean;
  require_exceptions_section: boolean;
}
export const BOARD_PACK_SETTINGS: BoardPackSettings & { labels: { en: string; ar: string } } = {
  enabled: false,
  max_sections: 12,
  require_decisions_section: true,
  require_exceptions_section: true,
  labels: { en: "Board pack", ar: "حزمة مجلس الإدارة" },
};

/** Stored settings (reports.board_pack) over the defaults, clamped to sane bounds. */
export function boardPackSettings(raw: unknown): BoardPackSettings {
  const r = (raw ?? {}) as Partial<BoardPackSettings>;
  const max = typeof r.max_sections === "number" && Number.isFinite(r.max_sections)
    ? Math.max(0, Math.trunc(r.max_sections)) : BOARD_PACK_SETTINGS.max_sections; // 0 = no limit, no clamp
  return {
    enabled: r.enabled === true,
    max_sections: max,
    require_decisions_section: r.require_decisions_section !== false,
    require_exceptions_section: r.require_exceptions_section !== false,
  };
}

/** The sections one pack carries under the settings: the decisions/exceptions
 *  slot is required only when the admin requires it, and the pack never
 *  carries more than max_sections sections. */
export function boardPackSections(cfg: BoardPackSettings): BoardPackSectionDef[] {
  const sections = BOARD_PACK_SECTIONS
    .map((s) => s.key === "exceptions"
      ? { ...s, required: cfg.require_decisions_section || cfg.require_exceptions_section }
      : s);
  return cfg.max_sections > 0 ? sections.slice(0, cfg.max_sections) : sections;
}

export interface BoardPackSectionDef {
  key: string;
  /** Existing Report Center catalogue key this section reads; null for narrative slots. */
  report_key: string | null;
  title_en: string;
  title_ar: string;
  required: boolean;
}

export const BOARD_PACK_SECTIONS: BoardPackSectionDef[] = [
  { key: "executive_summary", report_key: null, title_en: "Executive summary", title_ar: "الملخص التنفيذي", required: true },
  { key: "portfolio_health", report_key: "pmo_metrics", title_en: "Portfolio health and metrics", title_ar: "صحة المحفظة والمؤشرات", required: true },
  { key: "delivery", report_key: "site_portfolio", title_en: "Delivery and On-Air", title_ar: "التسليم والربط On-Air", required: true },
  { key: "exceptions", report_key: null, title_en: "Exceptions and decisions asked", title_ar: "الاستثناءات والقرارات المطلوبة", required: true },
  { key: "risks", report_key: "risk_register", title_en: "Top risks", title_ar: "أهم المخاطر", required: false },
  { key: "finance", report_key: "invoices_overview", title_en: "Finance", title_ar: "المالية", required: false },
  { key: "contractors", report_key: "contractor_ranking", title_en: "Contractor performance", title_ar: "أداء المقاولين", required: false },
  { key: "outlook", report_key: null, title_en: "Outlook and next period", title_ar: "التوقعات والفترة القادمة", required: false },
];

export interface BoardPackAssembly {
  sections: { key: string; report_key: string | null; title_en: string; title_ar: string; present: boolean }[];
  /** Required sections with no readable report or no narrative: named, never hidden. */
  missing_required: string[];
  complete: boolean;
}

/**
 * Assemble the pack for one caller: `readableReportKeys` are the catalogue keys the
 * caller may view, `narratives` the filled narrative slots. Order is the defined
 * order; completeness is every required section present.
 */
export function assembleBoardPack(input: {
  readableReportKeys: string[];
  narratives: Record<string, string | null | undefined>;
  sections?: BoardPackSectionDef[];
}): BoardPackAssembly {
  const defs = input.sections ?? BOARD_PACK_SECTIONS;
  const readable = new Set(input.readableReportKeys);
  const sections = defs.map((d) => ({
    key: d.key,
    report_key: d.report_key,
    title_en: d.title_en,
    title_ar: d.title_ar,
    present: d.report_key !== null
      ? readable.has(d.report_key)
      : (input.narratives[d.key] ?? "").trim().length > 0,
  }));
  const missing_required = defs.filter((d, i) => d.required && !sections[i]?.present).map((d) => d.key);
  return { sections, missing_required, complete: missing_required.length === 0 };
}
