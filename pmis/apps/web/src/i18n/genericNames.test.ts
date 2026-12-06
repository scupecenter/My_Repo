import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

/** AH-32: no third-party platform or product name in a UI label (EN and AR). Names are generic: "company sign-in", "spreadsheet", "team chat". */
const NAMES = /microsoft|office ?365|\bm365\b|\bexcel\b|outlook|whatsapp|telegram|slack|\bgoogle\b|\bapple\b|dropbox|onedrive|sharepoint|\bjira\b|\bnotion\b|trello|airtable|power ?bi|docusign|salesforce|gmail|github|مايكروسوفت|إكسل|اكسل|واتساب|تيليغرام|سلاك|أوتلوك|جوجل|غوغل/i;
const walk = (o: unknown, path: string, out: string[]) => {
  if (typeof o === 'string') { if (NAMES.test(o)) out.push(`${path}: ${o.slice(0, 80)}`); }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, out);
};
describe('generic names in the UI text', () => {
  for (const [name, dict] of [['en', en], ['ar', ar]] as const) {
    it(`${name}: no platform or product names`, () => {
      const hits: string[] = [];
      walk(dict, name, hits);
      expect(hits).toEqual([]);
    });
  }
});
