import { describe, expect, it } from 'vitest';
import { sortTemplates, templateViewBody, validateTemplateDefinition, type TemplateDto } from '../src/reports/report-template';

describe('report template definition validation', () => {
  const good = { screen_key: 'register-permits', filters: { advanced: { op: 'and', items: [] } }, columns: { order: ['status'] }, default_format: 'xlsx', schedule: { cadence: 'weekly' }, default_recipients: ['team-a'] };
  it('accepts a complete definition', () => {
    expect(validateTemplateDefinition(good)).toEqual([]);
  });
  it('refuses an unknown key, a bad screen and a bad format', () => {
    expect(validateTemplateDefinition({ screen_key: 'dashboard', default_format: 'csv', sql: 'select 1' })).toEqual([
      'Unknown key: sql.',
      'A template needs a register screen (register-<key>).',
      'default_format is xlsx or pdf.',
    ]);
  });
  it('refuses a bad cadence and a non-array recipients list', () => {
    expect(validateTemplateDefinition({ screen_key: 'register-quality', schedule: { cadence: 'hourly' }, default_recipients: 'all' })).toEqual([
      'schedule.cadence is daily, weekly or monthly.',
      'default_recipients must be an array.',
    ]);
  });
  it('refuses a non-object', () => {
    expect(validateTemplateDefinition('nope')).toEqual(['A template definition must be an object.']);
  });
});

describe('template instantiate body', () => {
  it('builds the saved-view body sv_save receives', () => {
    expect(templateViewBody({ screen_key: 'register-permits', filters: { a: 1 }, columns: { order: ['status'] } }, 'Open permits')).toEqual({
      screen_key: 'register-permits', name: 'Open permits', filters: { a: 1 }, columns: { order: ['status'] }, sort: [],
    });
  });
});

describe('template ordering', () => {
  const t = (id: string, name: string, is_default?: boolean): TemplateDto => ({
    id, name, scope_type: 'team', scope_key: 'a', status: 'published', version: 1, owner_id: null, is_default, row_version: 1,
    definition: { screen_key: 'register-permits' },
  });
  it('defaults first, then by name', () => {
    expect(sortTemplates([t('1', 'Zulu'), t('2', 'Alpha', true), t('3', 'Beta')]).map((x) => x.name)).toEqual(['Alpha', 'Beta', 'Zulu']);
  });
});
