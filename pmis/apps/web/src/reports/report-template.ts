/**
 * Report definition templates (C1-2, migration 10261): pure helpers, unit-tested without a database.
 * Mirror: pmis/apps/api/src/reports/report-template.ts keeps the same validation for the API; keep
 * the two copies identical.
 */

export type TemplateScopeType = 'organisation' | 'team' | 'project';

export interface TemplateDefinition {
  screen_key: string;
  filters?: Record<string, unknown>;
  columns?: Record<string, unknown>;
  sort?: { id: string; dir: 'asc' | 'desc' }[];
  layout?: Record<string, unknown>;
  default_format?: 'xlsx' | 'pdf';
  schedule?: { cadence?: 'daily' | 'weekly' | 'monthly'; weekday?: number; day_of_month?: number; mail?: boolean };
  default_recipients?: string[];
}

export interface TemplateDto {
  id: string;
  name: string;
  scope_type: TemplateScopeType;
  scope_key: string;
  status: 'draft' | 'published' | 'archived';
  version: number;
  owner_id: string | null;
  is_default?: boolean;
  row_version: number;
  definition: TemplateDefinition;
}

const DEFINITION_KEYS = new Set(['screen_key', 'filters', 'columns', 'sort', 'layout', 'default_format', 'schedule', 'default_recipients']);

/** Validates a template definition the same way the database does (report_template_definition_valid). */
export const validateTemplateDefinition = (def: unknown): string[] => {
  const errors: string[] = [];
  if (!def || typeof def !== 'object' || Array.isArray(def)) return ['A template definition must be an object.'];
  const d = def as Record<string, unknown>;
  for (const k of Object.keys(d)) if (!DEFINITION_KEYS.has(k)) errors.push(`Unknown key: ${k}.`);
  if (typeof d.screen_key !== 'string' || !/^register-[a-z][a-z0-9_-]{1,80}$/.test(d.screen_key)) errors.push('A template needs a register screen (register-<key>).');
  if (d.default_format !== undefined && d.default_format !== 'xlsx' && d.default_format !== 'pdf') errors.push('default_format is xlsx or pdf.');
  if (d.schedule !== undefined) {
    if (!d.schedule || typeof d.schedule !== 'object' || Array.isArray(d.schedule)) errors.push('schedule must be an object.');
    else {
      const cad = (d.schedule as Record<string, unknown>).cadence;
      if (cad !== undefined && cad !== 'daily' && cad !== 'weekly' && cad !== 'monthly') errors.push('schedule.cadence is daily, weekly or monthly.');
    }
  }
  if (d.default_recipients !== undefined && !Array.isArray(d.default_recipients)) errors.push('default_recipients must be an array.');
  return errors;
};

/** The saved-view body a template instantiates into (what sv_save receives). */
export const templateViewBody = (def: TemplateDefinition, name: string): Record<string, unknown> => ({
  screen_key: def.screen_key,
  name,
  filters: def.filters ?? {},
  columns: def.columns ?? {},
  sort: def.sort ?? [],
});

/** The templates a scope may use, defaults first, then by name. */
export const sortTemplates = (templates: TemplateDto[]): TemplateDto[] =>
  [...templates].sort((a, b) => Number(b.is_default ?? false) - Number(a.is_default ?? false) || a.name.localeCompare(b.name));
