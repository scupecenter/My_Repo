import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { CommandPalette, siteIdTokens } from './CommandPalette';

const NAV = [{ key: 'sites', to: '/sites' }, { key: 'messages', to: '/messages' }];

function renderPalette() {
  function Wrap() {
    const [open, setOpen] = useState(true);
    return <CommandPalette open={open} onOpenChange={setOpen} items={NAV} />;
  }
  return renderApp(<Wrap />);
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

  it('fits a phone: logical insets (no fixed width wider than the screen), long items wrap, and a close button', async () => {
    renderPalette();
    const box = screen.getByTestId('palette');
    expect(box.className).toContain('inset-x-3');
    expect(box.className).toContain('overflow-x-hidden');
    expect(box.className).not.toMatch(/w-\[min\(560px,92vw\)\]|\bleft-|\bright-/);
    expect(screen.getByTestId('palette-close')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('palette-close'));
    await waitFor(() => expect(screen.queryByTestId('palette')).toBeNull());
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
});
