import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { CommandPalette, PAGES_KEY, PAGES_MAX, pushPage, siteIdTokens } from './CommandPalette';
import { recordClaimOps } from '@/lib/quickCreate';
import type { RegisterRecord } from '@/api/types';

const NAV = [{ key: 'sites', to: '/sites', group: 'site_register' }, { key: 'messages', to: '/messages', group: 'home' }];

function renderPalette() {
  return renderApp(<CommandPalette open onOpenChange={() => {}} items={NAV} />);
}

describe('siteIdTokens', () => {
  it('reads a list of Site IDs and leaves ordinary text alone', () => {
    expect(siteIdTokens('TR-101\nBN-205, tr-101 ZW-9')).toEqual(['TR-101', 'BN-205', 'ZW-9']);
    expect(siteIdTokens('Tripoli site')).toBeNull();
    expect(siteIdTokens('TR-101')).toBeNull();
  });
});

describe('CommandPalette (global search)', () => {
  it('lists the matching records by group, with the matched text highlighted', async () => {
    renderPalette();
    await userEvent.type(screen.getByTestId('palette-input'), 'tr-101');
    await waitFor(() => expect(screen.getByTestId('palette-section-sites')).toBeInTheDocument(), { timeout: 3000 });
    const hit = document.querySelector('[data-testid^="palette-hit-sites-"]') as HTMLElement;
    expect(hit).not.toBeNull();
    expect(hit.querySelector('mark')?.textContent).toBe('TR-101');
  });

  it('turns a pasted list of Site IDs into one Site ID in list action and reports the IDs not found', async () => {
    renderPalette();
    await userEvent.type(screen.getByTestId('palette-input'), 'TR-101 BN-205 ZZ-999');
    await waitFor(() => expect(screen.getByTestId('palette-site-list')).toBeInTheDocument(), { timeout: 3000 });
    expect(screen.getByTestId('palette-not-found').textContent).toContain('ZZ-999');
    expect(screen.queryByTestId('palette-section-sites')).toBeNull();
  });

  it('fits a phone: logical insets (no fixed width wider than the screen), long items wrap, and a close button', () => {
    renderPalette();
    const box = screen.getByTestId('palette');
    expect(box.className).toContain('inset-x-3');
    expect(box.className).toContain('overflow-x-hidden');
    expect(box.className).not.toMatch(/w-\[min\(560px,92vw\)\]|\bleft-|\bright-/);
    expect(screen.getByTestId('palette-close')).toBeInTheDocument();
  });

  it('moves the active option with the arrow keys', async () => {
    renderPalette();
    const input = screen.getByTestId('palette-input');
    await userEvent.type(input, 'tr-101');
    await waitFor(() => expect(screen.getByTestId('palette-section-sites')).toBeInTheDocument(), { timeout: 3000 });
    const first = input.getAttribute('aria-activedescendant');
    await userEvent.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).not.toBe(first);
  });
});

describe('CommandPalette v2 (UX-1)', () => {
  it('with nothing typed it offers Copy link, and a typed word finds what the person may create', async () => {
    const { signIn } = await import('@/test/utils');
    await signIn('pm');
    renderPalette();
    expect(await screen.findByTestId('palette-copy-link')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('palette-input'), 'new site');
    expect(await screen.findByTestId('palette-create-site')).toBeInTheDocument();
    expect(screen.queryByTestId('palette-copy-link')).toBeNull();
  });
});

describe('Create with the current site (UX-1)', () => {
  it('on a site page the New message entry carries the site, and opens the form with it as the subject', async () => {
    const { signIn } = await import('@/test/utils');
    const { visitRecord } = await import('@/lib/recordMemory');
    const { siteContext, quickCreateItems } = await import('@/lib/quickCreate');
    await signIn('pm');
    const rec = { kind: 'site' as const, id: 'abc-1', code: 'TR101', name: 'Tripoli North', path: '/sites/abc-1' };
    visitRecord(rec, 'sig');
    expect(siteContext('/sites/abc-1/tasks', [rec])).toEqual({ code: 'TR101', name: 'Tripoli North' });
    expect(siteContext('/sites/new', [rec])).toBeNull();
    expect(siteContext('/messages', [rec])).toBeNull();
    const t = ((k: string) => k) as never;
    const on = quickCreateItems(undefined, new Set(['messages']), t, siteContext('/sites/abc-1', [rec]));
    expect(on[0]!.to).toBe('/messages?new=1&subject=TR101%20Tripoli%20North');
    expect(quickCreateItems(undefined, new Set(['messages']), t, null)[0]!.to).toBe('/messages');
  });

  it('DS-7: every option shows an icon and a type badge, and the key hints are listed', async () => {
    renderPalette();
    const input = screen.getByTestId('palette-input');
    await userEvent.type(input, 'tr-101');
    await waitFor(() => expect(screen.getByTestId('palette-section-sites')).toBeInTheDocument(), { timeout: 3000 });
    const hit = document.querySelector('[data-testid^="palette-hit-sites-"]') as HTMLElement;
    expect(hit.querySelector('svg')).not.toBeNull();
    expect(hit.textContent).toContain('Sites');
    expect(screen.getByTestId('palette-keys').textContent).toContain('Esc');
  });

  it('DS-7: a page option carries the menu icon and the Page badge', async () => {
    renderPalette();
    await userEvent.type(screen.getByTestId('palette-input'), 'Site');
    expect(await screen.findByTestId('palette-sites-icon')).toBeInTheDocument();
    expect(screen.getByTestId('palette-sites-type').textContent).toBe('Page');
  });

  it('DS-7: a typed word finds the Settings tabs and sections (the SL-1 index) with the Settings badge', async () => {
    const { signIn } = await import('@/test/utils');
    await signIn('pm');
    renderPalette();
    await userEvent.type(screen.getByTestId('palette-input'), 'weights');
    expect(await screen.findByTestId('palette-section-settings')).toBeInTheDocument();
    const hit = screen.getByTestId('palette-settings-sla-weights');
    expect(hit.textContent).toContain('Weights');
    expect(screen.getByTestId('palette-settings-sla-weights-type').textContent).toBe('Settings');
    expect(hit.querySelector('svg')).not.toBeNull();
  });

  it('UX-1: no claim command off a record page', async () => {
    renderPalette();
    expect(screen.queryByTestId('palette-claim')).toBeNull();
    expect(screen.queryByTestId('palette-release')).toBeNull();
  });
});

describe('recordClaimOps (UX-1)', () => {
  const rec = (over: Record<string, unknown>) => ({ allowed_actions: ['review'], ball_in_court: { level: 2, holders: [{}, {}] }, ...over }) as unknown as RegisterRecord;
  it('offers Claim only to a person who may review or approve a group level nobody holds', () => {
    expect(recordClaimOps(rec({}), 'u1')).toEqual(['claim']);
    expect(recordClaimOps(rec({ allowed_actions: ['view'] }), 'u1')).toEqual([]);
    expect(recordClaimOps(rec({ ball_in_court: { level: 2, holders: [{}] } }), 'u1')).toEqual([]);
    expect(recordClaimOps(undefined, 'u1')).toEqual([]);
  });
  it('offers Release only to the person who holds the claim', () => {
    const held = rec({ ball_in_court: { level: 2, holders: [{}, {}], claimed_by: { id: 'u1' } } });
    expect(recordClaimOps(held, 'u1')).toEqual(['release']);
    expect(recordClaimOps(held, 'u2')).toEqual([]);
  });
});

describe('CommandPalette DS-7 (groups and last pages)', () => {
  it('keeps the last pages once each and no more than the limit', () => {
    expect(pushPage(['a', 'b'], 'b')).toEqual(['b', 'a']);
    const many = ['1', '2', '3', '4', '5'];
    expect(pushPage(many, '6')).toHaveLength(PAGES_MAX);
    expect(pushPage(many, '6')[0]).toBe('6');
  });

  it('lists the pages under their menu group and the last pages first, with a clear link', async () => {
    localStorage.setItem(PAGES_KEY, JSON.stringify(['messages']));
    renderPalette();
    expect(screen.getByTestId('palette-section-recent-pages')).toBeInTheDocument();
    expect(screen.getByTestId('palette-lastpage-messages')).toBeInTheDocument();
    expect(screen.getByTestId('palette-section-nav-site_register')).toBeInTheDocument();
    expect(screen.getByTestId('palette-section-nav-home')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('palette-clear-pages'));
    expect(screen.queryByTestId('palette-section-recent-pages')).toBeNull();
    expect(localStorage.getItem(PAGES_KEY)).toBe('[]');
    localStorage.clear();
  });
});
