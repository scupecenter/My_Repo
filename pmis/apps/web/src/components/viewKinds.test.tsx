import { describe, expect, it } from 'vitest';
import i18n from '@/i18n';
import { LAYOUT_KEYS, layoutEmpty, layoutParams, layoutSaved, menuLayoutParam, menuLayoutSaved, viewOptions } from './viewKinds';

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

  it('defines the saved layout keys once: the layout and the options of each layout', () => {
    expect([...LAYOUT_KEYS].sort()).toEqual(['board_by', 'calf', 'chk', 'chm', 'chx', 'lane', 'layout', 'pvc', 'pvm', 'pvr', 'tl']);
    expect(Object.values(layoutEmpty()).every((v) => v === '')).toBe(true);
  });

  it('saves only the options of the layout that is on, and the list as empty', () => {
    const url: Record<string, string> = { board_by: 'state', lane: 'region', chx: 'state', pvr: 'type', tl: 'start' };
    const get = (k: string) => url[k];
    expect(layoutSaved('board', get)).toMatchObject({ layout: 'board', board_by: 'state', lane: 'region', chx: '', pvr: '', tl: '' });
    expect(layoutSaved('chart', get)).toMatchObject({ layout: 'chart', chx: 'state', board_by: '', lane: '' });
    expect(layoutSaved('timeline', get)).toMatchObject({ layout: 'timeline', tl: 'start', pvr: '' });
    expect(layoutSaved('list', get)).toEqual(layoutEmpty());
  });

  it('applies a saved view as the full set of layout params, empty where the view has none', () => {
    expect(layoutParams({ layout: 'pivot', pvr: 'type', junk: 'x' })).toEqual({ ...layoutEmpty(), layout: 'pivot', pvr: 'type' });
    expect(layoutParams({})).toEqual(layoutEmpty());
  });

  it('keeps the Site Master menu views as list or wide', () => {
    expect(menuLayoutSaved(true)).toBe('wide');
    expect(menuLayoutSaved(false)).toBe('list');
    expect(menuLayoutParam('wide')).toBe('wide');
    expect(menuLayoutParam('list')).toBe('');
    expect(menuLayoutParam(undefined)).toBe('');
  });
});
