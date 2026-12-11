import { describe, expect, it } from 'vitest';
import { normalizePasteName, parsePastedNames } from './pasteNames';

describe('parsePastedNames (DI-10)', () => {
  it('splits lines and semicolons, strips bullets and drops empty lines', () => {
    const r = parsePastedNames('• Alpha Site\n- Beta Site\n1. Gamma Site; Delta Site\nThanks\n', 'site');
    expect(r.names).toEqual(['Alpha Site', 'Beta Site', 'Gamma Site', 'Delta Site']);
    expect(r.skipped).toBe(1);
    expect(r.capped).toBe(false);
  });

  it('splits on commas for site and contractor kinds', () => {
    expect(parsePastedNames('Alpha, Beta, Gamma', 'site').names).toEqual(['Alpha', 'Beta', 'Gamma']);
    expect(parsePastedNames('Alpha, Beta', 'contractor').names).toEqual(['Alpha', 'Beta']);
    expect(parsePastedNames('Alpha, Beta', 'stakeholder').names).toEqual(['Alpha', 'Beta']);
    expect(parsePastedNames('Alpha, Beta', 'risk').names).toEqual(['Alpha', 'Beta']);
  });

  it('does not split a person name on a comma (R5-32 comma trap)', () => {
    const r = parsePastedNames('Smith, John\nDoe, Jane', 'user');
    expect(r.names).toEqual(['Smith, John', 'Doe, Jane']);
  });

  it('drops English and Arabic greetings, signatures and mail headers', () => {
    const r = parsePastedNames('Hi team,\nSubject: sites to add\nAlpha Site\nBest regards,\nAhmed', 'site');
    expect(r.names).toEqual(['Alpha Site', 'Ahmed']);
    expect(r.skipped).toBe(3);
    const ar = parsePastedNames('السلام عليكم\nالموضوع: مواقع جديدة\nموقع ألفا\nمع تحياتي', 'site');
    expect(ar.names).toEqual(['موقع ألفا']);
    expect(ar.skipped).toBe(3);
  });

  it('drops Arabic register headers (P5-7)', () => {
    const r = parsePastedNames('أصحاب المصلحة:\nأحمد علي\nالمخاطر:\nخطر التأخير', 'stakeholder');
    expect(r.names).toEqual(['أحمد علي', 'خطر التأخير']);
  });

  it('strips a note suffix but keeps a real parenthesised part of a name', () => {
    const r = parsePastedNames('Alpha Site (note)\nBeta Site (North)\nGamma Site - ملاحظة', 'site');
    expect(r.names).toEqual(['Alpha Site', 'Beta Site (North)', 'Gamma Site']);
  });

  it('de-duplicates on the normalised form, keeping the first spelling', () => {
    const r = parsePastedNames('أحمد علي\nاحمد على\nAHMED ALI\nAhmed Ali', 'user');
    expect(r.names).toEqual(['أحمد علي', 'AHMED ALI']);
    expect(r.skipped).toBe(2);
  });

  it('caps the list at maxNames and reports the over-limit count (R5-33)', () => {
    const r = parsePastedNames('A\nB\nC\nD\nE', 'site', 3);
    expect(r.names).toEqual(['A', 'B', 'C']);
    expect(r.overCap).toBe(2);
    expect(r.capped).toBe(true);
  });

  it('normalises Arabic letter forms for comparison only', () => {
    expect(normalizePasteName('أحمد عَلِيّ')).toBe(normalizePasteName('احمد علي'));
    expect(normalizePasteName('Site  A')).toBe('site a');
  });
});
