import { describe, expect, it } from 'vitest';
import type { Layout } from './navLayout';
import { applySidebarOverlay, isHideable, isMovable, sanitizeUiNav, withoutHidden } from './sidebarPrefs';

/** 0242 (owner approval 2026-11-27, the improvement proposal item 4): the personal sidebar overlay. */

const layout = (): Layout => ({
  headings: [
    { id: 'work', name_en: 'Work', name_ar: 'العمل', icon: null, children: ['my_work', 'inbox', { id: 'sub', name_en: 'S', name_ar: 'س', icon: null, children: ['messages', 'approvals'] }] },
    { id: 'home', name_en: 'Home', name_ar: 'الرئيسية', icon: null, children: ['dashboard'] },
  ],
});

describe('sanitizeUiNav', () => {
  it('keeps the known keys with allowed values; anything else drops out', () => {
    expect(sanitizeUiNav(null)).toEqual({});
    expect(sanitizeUiNav('x')).toEqual({});
    expect(sanitizeUiNav([])).toEqual({});
    expect(sanitizeUiNav({ badge_style: 'huge', hidden: 'no', unknown: [1] })).toEqual({});
    expect(sanitizeUiNav({ badge_style: 'dot', pins: ['a', 'a', 'b'] })).toEqual({ badge_style: 'dot', pins: ['a', 'b'] });
    expect(sanitizeUiNav({ hidden: ['Bad Key', 'ok.key', 7] })).toEqual({ hidden: ['ok.key'] });
  });

  it('caps the lists (pins at 20, hidden and order at 200)', () => {
    expect(sanitizeUiNav({ pins: Array.from({ length: 25 }, (_, i) => `k${i}`) }).pins).toHaveLength(20);
    expect(sanitizeUiNav({ hidden: Array.from({ length: 250 }, (_, i) => `k${i}`) }).hidden).toHaveLength(200);
  });
});

describe('applySidebarOverlay', () => {
  it('hides the screens of a heading and of a sub-heading', () => {
    const l = applySidebarOverlay(layout(), { hidden: ['inbox', 'approvals'] });
    expect(l.headings[0]!.children[0]).toBe('my_work');
    const sub = l.headings[0]!.children[1] as { children: string[] };
    expect(sub.children).toEqual(['messages']);
    expect(l.headings[1]!.children).toEqual(['dashboard']);
  });

  it('orders the named screens first inside their heading; the rest keep the organization order; sub-headings stay in place', () => {
    const l = applySidebarOverlay(layout(), { order: ['approvals', 'dashboard', 'inbox'] });
    const work = l.headings[0]!;
    expect(work.children[0]).toBe('inbox');
    expect(work.children[1]).toBe('my_work');
    expect(work.children[2]).toMatchObject({ id: 'sub', children: ['approvals', 'messages'] });
    expect(l.headings[1]!.children).toEqual(['dashboard']);
  });

  it('an order saved before the steering committee entry existed keeps it immediately above PMO', () => {
    const home: Layout = { headings: [{ id: 'home', name_en: 'Home', name_ar: 'الرئيسية', icon: null, children: ['dashboard', 'steering_committee', 'pmo'] }] };
    expect(applySidebarOverlay(home, { order: ['pmo', 'dashboard'] }).headings[0]!.children).toEqual(['steering_committee', 'pmo', 'dashboard']);
    // an explicit order naming the committee is respected as saved
    expect(applySidebarOverlay(home, { order: ['pmo', 'steering_committee'] }).headings[0]!.children).toEqual(['pmo', 'steering_committee', 'dashboard']);
  });

  it('ignores keys the menu does not have', () => {
    expect(applySidebarOverlay(layout(), { order: ['nope'], hidden: ['nope'] })).toEqual(layout());
  });

  it('no prefs: the organization layout as it is', () => {
    expect(applySidebarOverlay(layout(), null)).toEqual(layout());
    expect(applySidebarOverlay(layout(), {})).toEqual(layout());
  });
});

describe('Dashboard is never hideable, and the search follows the personal hide', () => {
  it('drops dashboard from a stored hidden list', () => {
    expect(isHideable('dashboard')).toBe(false);
    expect(sanitizeUiNav({ hidden: ['dashboard', 'warehouse'] }).hidden).toEqual(['warehouse']);
  });
  it('withoutHidden leaves out the hidden screens', () => {
    const items = [{ key: 'dashboard' }, { key: 'warehouse' }];
    expect(withoutHidden(items, { hidden: ['warehouse', 'dashboard'] }).map((i) => i.key)).toEqual(['dashboard']);
    expect(withoutHidden(items, null)).toHaveLength(2);
  });
});

describe('N6 part 2: the personal menu layout (moves and heading order)', () => {
  it('moves a screen under another heading and keeps the rest', () => {
    const out = applySidebarOverlay(layout(), { moves: { inbox: 'home' } });
    expect(out.headings[0]!.children).toEqual(['my_work', { id: 'sub', name_en: 'S', name_ar: 'س', icon: null, children: ['messages', 'approvals'] }]);
    expect(out.headings[1]!.children).toEqual(['dashboard', 'inbox']);
  });
  it('ignores a move to a heading that does not exist', () => {
    expect(applySidebarOverlay(layout(), { moves: { inbox: 'nowhere' } })).toEqual(layout());
  });
  it('never moves an admin-only screen, nor anything into the Admin heading', () => {
    expect(isMovable('admin.users')).toBe(false);
    expect(isMovable('data_reset')).toBe(false);
    expect(isMovable('inbox')).toBe(true);
    expect(sanitizeUiNav({ moves: { 'admin.users': 'work', data_reset: 'work', inbox: 'admin', messages: 'home' } }).moves).toEqual({ messages: 'home' });
  });
  it('orders the main headings and keeps Admin last', () => {
    const l = layout();
    l.headings.push({ id: 'admin', name_en: 'Admin', name_ar: 'الإدارة', icon: null, children: ['admin.users'] });
    const out = applySidebarOverlay(l, { heading_order: ['home', 'work', 'admin'] });
    expect(out.headings.map((h) => h.id)).toEqual(['home', 'work', 'admin']);
    const out2 = applySidebarOverlay(l, { heading_order: ['admin', 'home'] });
    expect(out2.headings.map((h) => h.id)).toEqual(['home', 'work', 'admin']);
  });
  it('hiding still only hides a moved screen', () => {
    const out = applySidebarOverlay(layout(), { moves: { inbox: 'home' }, hidden: ['inbox'] });
    expect(out.headings[1]!.children).toEqual(['dashboard']);
  });
});
