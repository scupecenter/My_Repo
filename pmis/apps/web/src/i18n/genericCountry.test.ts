import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

/** M-2: no country name and no capital-city clock in a UI label (EN and AR). The text says "the country" and "project time". Region and map-city labels are data (seeded regions) and are not checked. */
const NAMES = /\blibya\b|\blibyan\b|tripoli (time|dates|clock)|\(tripoli\)|ليبيا|الليبي|بتوقيت طرابلس|بتاريخ طرابلس|\(طرابلس\)/i;
const walk = (o: unknown, path: string, out: string[]) => {
  if (typeof o === 'string') { if (NAMES.test(o)) out.push(`${path}: ${o.slice(0, 80)}`); }
  else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) walk(v, `${path}.${k}`, out);
};
describe('generic country names in the UI text', () => {
  for (const [name, dict] of [['en', en], ['ar', ar]] as const) {
    it(`${name}: no country name or capital-city clock`, () => {
      const hits: string[] = [];
      walk(dict, name, hits);
      expect(hits).toEqual([]);
    });
  }
});
