import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { PartyPicker } from './PartyPicker';
import type { PartyPickerItem } from '@/api/parties';

/** U-21 (0.15.4033): the shared person-or-company picker over GET /parties/picker. */
describe('PartyPicker', () => {
  it('finds people and companies by one search and reports the pick', async () => {
    await signIn('pm');
    const onPick = vi.fn();
    renderApp(<PartyPicker onPick={(p: PartyPickerItem) => onPick(p)} />);
    const u = userEvent.setup();
    await u.type(screen.getByTestId('party-picker-search'), 'Demo');
    const opts = await screen.findAllByTestId(/^party-picker-opt-person-/);
    await u.click(opts[0]!);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ party_kind: 'person' }));
  });

  it('limits the kinds when asked (company only)', async () => {
    await signIn('pm');
    const onPick = vi.fn();
    renderApp(<PartyPicker kinds="company" onPick={(p: PartyPickerItem) => onPick(p)} />);
    const u = userEvent.setup();
    await u.type(screen.getByTestId('party-picker-search'), 'Al-Nahda');
    const opts = await screen.findAllByTestId(/^party-picker-opt-company-/);
    await u.click(opts[0]!);
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ party_kind: 'company', display_name: 'Al-Nahda Contracting' }));
    expect(screen.queryByTestId(/^party-picker-opt-person-/)).toBeNull();
  });

  it('shows the empty text when nothing matches', async () => {
    await signIn('pm');
    renderApp(<PartyPicker onPick={() => undefined} />);
    const u = userEvent.setup();
    await u.type(screen.getByTestId('party-picker-search'), 'zzzzzz');
    expect(await screen.findByTestId('party-picker-none')).toBeInTheDocument();
  });
});
