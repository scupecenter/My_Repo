import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { FrozenColumnsSettings } from './settings/FrozenColumnsSettings';

/** AGR-FROZEN-COLS-SITEHUB: the personal picker in Settings > Screens > Tables. The draft store round trip is the store's own (mocked here). */
const h = vi.hoisted(() => ({ saved: [] as number[][] }));
vi.mock('@/api/views', async (orig) => {
  const m = await orig<typeof import('@/api/views')>();
  return {
    ...m,
    getDraft: vi.fn(async () => null),
    saveDraft: vi.fn(async (_k: string, p: { ords: number[] }) => { h.saved.push(p.ords); return { version: 1, payload: p, saved_at: new Date().toISOString() }; }),
    discardDraft: vi.fn(async () => { h.saved.push([]); }),
  };
});

describe('Frozen columns settings', () => {
  it('picks up to three extra columns, keeps the order, and unfreezes', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<FrozenColumnsSettings />);
    const list = await screen.findByTestId('frozen-cols-list');
    await waitFor(() => expect(list.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThan(3));
    const boxes = Array.from(list.querySelectorAll('input[type="checkbox"]')) as HTMLInputElement[];
    expect(screen.queryByTestId('frozen-opt-1')).toBeNull();
    expect(screen.queryByTestId('frozen-opt-2')).toBeNull();
    const ords = boxes.slice(0, 4).map((b) => Number(b.getAttribute('data-testid')!.replace('frozen-opt-', '')));
    for (const o of ords.slice(0, 3)) await u.click(await screen.findByTestId(`frozen-opt-${o}`));
    expect(screen.getByTestId('frozen-full')).toBeInTheDocument();
    expect((screen.getByTestId(`frozen-opt-${ords[3]}`) as HTMLInputElement).disabled).toBe(true);
    await u.click(screen.getByTestId(`frozen-down-${ords[0]}`));
    expect(h.saved[h.saved.length - 1]).toEqual([ords[1], ords[0], ords[2]]);
    await u.click(screen.getByTestId('frozen-reset'));
    expect(screen.getByTestId('frozen-none')).toBeInTheDocument();
    expect(h.saved[h.saved.length - 1]).toEqual([]);
  });
});
