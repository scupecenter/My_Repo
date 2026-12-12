import { describe, expect, it } from 'vitest';
import { connectCitations, deterministicAnswer, resolveAsk, verifyCitations } from '../src/ai/ai-deterministic';

describe('tier-0 deterministic ask (one AI engine)', () => {
  it('strips every engine keyword from the term', () => {
    expect(resolveAsk('weekly report please')).toEqual({ engine: 'report', term: null });
    expect(resolveAsk('saved views')).toEqual({ engine: 'none' });
    expect(resolveAsk('show me the saved view weekly sites')).toEqual({ engine: 'view', name: 'sites' });
  });
  it('keeps a full site code as the search term', () => {
    expect(resolveAsk('DEMO-BNG-0005')).toEqual({ engine: 'search', term: 'DEMO-BNG-0005' });
  });
  it('count intent in English and Arabic', () => {
    expect(resolveAsk('how many sites in region 3 are completed?')).toMatchObject({ engine: 'count' });
    expect(resolveAsk('كم عدد المواقع المكتملة؟')).toMatchObject({ engine: 'count' });
  });
  it('deterministic answer counts only records read and flags the cap', () => {
    const recs = [{ kind: 'site', id: '1', display: 'Site A' }, { kind: 'site', id: '2', display: 'Site B' }];
    const a = deterministicAnswer({ engine: 'count', screen: 'sites', conditions: [] }, recs, { capped: true, lang: 'en' });
    expect(a).toContain('Matching records read: 2');
    expect(a).toContain('not a final total');
    expect(a).toContain('[site:1]');
  });
  it('free-form intents fall through to the provider tier', () => {
    expect(deterministicAnswer({ engine: 'search', term: 'x' }, [], { capped: false, lang: 'en' })).toBeNull();
    expect(deterministicAnswer({ engine: 'none' }, [], { capped: false, lang: 'en' })).toBeNull();
  });
  it('unverified citations are stripped server-side', () => {
    const r = verifyCitations('Done [site:1] and [site:99] plus [task:7].', [{ entity: 'site', id: '1' }]);
    expect(r.text).toContain('[site:1]');
    expect(r.text).not.toContain('site:99');
    expect(r.removed).toEqual(['[site:99]', '[task:7]']);
  });
  it('connect citations are labelled links', () => {
    expect(connectCitations([{ entity: 'site', id: 'A 1', display: 'Site A' }]))
      .toEqual([{ href: '/search?q=A%201', label: 'Site A' }]);
  });
});
