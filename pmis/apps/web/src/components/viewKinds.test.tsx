import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { viewOptions } from './viewKinds';

describe('viewKinds: the one definition of the data views (V-1)', () => {
  it('gives one name, hint and icon per kind, keeps the order and test ids given', () => {
    const t = i18n.getFixedT('en');
    const o = viewOptions(t, [{ kind: 'list', testid: 'x-list' }, { kind: 'wide', testid: 'x-wide' }, { kind: 'map', testid: 'x-map' }]);
    expect(o.map((x) => [x.id, x.testid])).toEqual([['list', 'x-list'], ['wide', 'x-wide'], ['map', 'x-map']]);
    expect(o.map((x) => x.label)).toEqual([t('view.list'), t('sites.wide'), t('sites.map')]);
    expect(o.every((x) => !!x.icon && !!x.hint)).toBe(true);
  });

  it('lets a screen replace the hint where the meaning differs (the timeline of Sites reads the site dates)', () => {
    const t = i18n.getFixedT('en');
    const [reg] = viewOptions(t, [{ kind: 'timeline', testid: 'a' }]);
    const [sites] = viewOptions(t, [{ kind: 'timeline', testid: 'b', hint: 'timeline.view_hint' }]);
    expect(reg!.hint).toBe(t('view.timeline_hint'));
    expect(sites!.hint).toBe(t('timeline.view_hint'));
    expect(reg!.hint).not.toBe(sites!.hint);
  });

  it('speaks Arabic through the same keys', () => {
    const t = i18n.getFixedT('ar');
    const [b] = viewOptions(t, [{ kind: 'board', testid: 'b' }]);
    expect(b!.label).toBe(t('board.board'));
    expect(b!.label).not.toBe('board.board');
  });
});
