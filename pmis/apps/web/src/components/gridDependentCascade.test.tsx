import { describe, expect, it } from 'vitest';
import type { ListCatalogue, ListValue, RegisterField } from '@/api/types';
import { dependentGridField } from './GridCellEditor';

const val = (code: string, parent_code: string | null = null): ListValue => ({
  id: code, code, label_en: code, aliases: [], groups: [], sort_order: 0, is_active: true, version: 1, parent_code,
});
const cat = (code: string, parent_catalogue: string | null, values: ListValue[]): ListCatalogue => ({
  code, name_en: code, critical: false, status: 'confirmed', allow_other: false, is_active: true, version: 1,
  parent_catalogue, values, used_by: [],
});
const fld = (code: string, listCode: string, options: string[]): RegisterField => ({
  code, label_en: code, type: 'list', list: { code: listCode, status: 'confirmed', critical: false, allow_other: false },
  options: options.map((o) => ({ value: o, label_en: o })),
});

const CATALOGUES = [
  cat('Region', null, [val('west'), val('east')]),
  cat('City', 'Region', [val('metro', 'west'), val('harbor', 'east'), val('other')]),
];
const FIELDS = [fld('region', 'Region', ['west', 'east']), fld('city', 'City', ['metro', 'harbor', 'other'])];

describe('dependent list cascade in the grid inline editor (F17 follow-up)', () => {
  it('offers only the children of the record parent value, plus parentless values', () => {
    const out = dependentGridField(FIELDS[1], FIELDS, CATALOGUES, { region: 'west', city: null });
    expect(out.options?.map((o) => o.value)).toEqual(['metro', 'other']);
  });
  it('offers every option while the parent value is empty (the server accepts any child then)', () => {
    const out = dependentGridField(FIELDS[1], FIELDS, CATALOGUES, { region: null, city: null });
    expect(out).toBe(FIELDS[1]);
  });
  it('leaves an independent list field untouched', () => {
    const out = dependentGridField(FIELDS[0], FIELDS, CATALOGUES, { region: 'west' });
    expect(out).toBe(FIELDS[0]);
  });
  it('offers every option when the parent list is not a field of the register', () => {
    const only = [FIELDS[1]];
    const out = dependentGridField(FIELDS[1], only, CATALOGUES, { city: null });
    expect(out).toBe(FIELDS[1]);
  });
  it('keeps the record current value selectable even when it no longer matches the parent', () => {
    const out = dependentGridField(FIELDS[1], FIELDS, CATALOGUES, { region: 'west', city: 'harbor' });
    expect(out.options?.map((o) => o.value)).toEqual(['metro', 'harbor', 'other']);
  });
  it('stays unchanged before the catalogues load', () => {
    expect(dependentGridField(FIELDS[1], FIELDS, undefined, { region: 'west' })).toBe(FIELDS[1]);
  });
  it('keeps every selected value of a multi_list even when several no longer match the parent', () => {
    const multi: RegisterField = { ...FIELDS[1], code: 'cities', type: 'multi_list' };
    const out = dependentGridField(multi, [FIELDS[0], multi], CATALOGUES, { region: 'west', cities: ['harbor', 'other'] });
    expect(out.options?.map((o) => o.value)).toEqual(['metro', 'harbor', 'other']);
  });
});
