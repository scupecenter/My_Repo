import { afterEach, describe, expect, it } from 'vitest';
import { fmtOrgNum, orgNa, resetOrgFormat, setOrgFormat } from './numberFormat';

/** Settings deep review item 22 (4732): the organization number format. */
describe('organization number format (4732)', () => {
  afterEach(() => resetOrgFormat());

  it('defaults are the former screen behavior: grouping on, the locale digits, the dash', () => {
    expect(fmtOrgNum(12345.678, { lang: 'en-US' })).toBe('12,345.678');
    expect(fmtOrgNum(1234.5, { lang: 'ar' })).toBe(new Intl.NumberFormat('ar', { maximumFractionDigits: 3, useGrouping: true }).format(1234.5));
    expect(orgNa()).toBe('–');
  });

  it('grouping off drops the separators', () => {
    setOrgFormat({ grouping: false });
    expect(fmtOrgNum(12345.678, { lang: 'en-US' })).toBe('12345.678');
  });

  it('arabic_digits forces Arabic-Indic digits whatever the screen language', () => {
    setOrgFormat({ arabicDigits: true });
    expect(fmtOrgNum(1234, { lang: 'en-US' })).toBe(new Intl.NumberFormat('ar-LY-u-nu-arab', { useGrouping: true }).format(1234));
  });

  it('an explicit locale (the charts) is kept unless arabic_digits is set', () => {
    expect(fmtOrgNum(1234.5, { locale: 'ar-LY-u-nu-latn', maxDigits: 2 })).toBe(new Intl.NumberFormat('ar-LY-u-nu-latn', { maximumFractionDigits: 2, useGrouping: true }).format(1234.5));
  });

  it('the not-available word replaces the dash when set', () => {
    setOrgFormat({ na: 'غير متاح' });
    expect(orgNa()).toBe('غير متاح');
  });
});
