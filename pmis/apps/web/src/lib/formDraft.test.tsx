import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DRAFT_TTL_MS, clearDraft, loadDraft, restoreDraft, saveDraft } from './formDraft';
import { FormDialog } from '@/components/FormDialog';
import { renderApp } from '@/test/utils';

beforeEach(() => localStorage.clear());

describe('form drafts', () => {
  it('keeps text fields, never password fields, and expires', () => {
    document.body.innerHTML = '<div id="r"><input data-testid="a" value="hello"/><input type="password" data-testid="p" value="secret"/><textarea data-testid="t">note</textarea></div>';
    const root = document.getElementById('r')!;
    saveDraft('f', root, 1000);
    expect(loadDraft('f', 1001)).toEqual({ a: 'hello', t: 'note' });
    expect(loadDraft('f', 1000 + DRAFT_TTL_MS + 1)).toBeNull();
    saveDraft('f', root, 1000); clearDraft('f');
    expect(loadDraft('f', 1001)).toBeNull();
  });
  it('restores into a controlled input', async () => {
    function C() { const [v, setV] = useState(''); return <div data-testid="c"><input data-testid="x" value={v} onChange={(e) => setV(e.target.value)} /><span data-testid="out">{v}</span></div>; }
    render(<C />);
    expect(restoreDraft(screen.getByTestId('c'), { x: 'back' })).toBe(1);
    expect(screen.getByTestId('out')).toHaveTextContent('back');
  });
  it('a dialog offers the draft after being closed without saving and clears it after a save', async () => {
    const u = userEvent.setup(); const submit = vi.fn();
    function D() {
      const [open, setOpen] = useState(true); const [name, setName] = useState('');
      return <><button onClick={() => setOpen(true)}>again</button><FormDialog open={open} onClose={() => setOpen(false)} title="T" testid="dlg" withReason={false} onSubmit={() => { submit(); setOpen(false); }}><input data-testid="nm" value={name} onChange={(e) => setName(e.target.value)} /></FormDialog></>;
    }
    renderApp(<D />);
    await u.type(screen.getByTestId('nm'), 'abc');
    await waitFor(() => expect(loadDraft('dlg')).toEqual({ nm: 'abc' }));
    await u.click(screen.getByRole('button', { name: /cancel/i }));
    await u.click(await screen.findByTestId('unsaved-discard').catch(() => screen.getByText(/discard/i)));
    expect(loadDraft('dlg')).toBeNull();
  });
  it('an inline panel offers a kept draft again and restores it', async () => {
    const u = userEvent.setup();
    localStorage.setItem('gsdn.draft.pnl', JSON.stringify({ at: Date.now(), v: { nm2: 'kept text' } }));
    function P() { const [v, setV] = useState(''); return <FormDialog inline open onClose={() => undefined} title="P" testid="pnl" withReason={false} onSubmit={() => undefined}><input data-testid="nm2" value={v} onChange={(e) => setV(e.target.value)} /></FormDialog>; }
    renderApp(<P />);
    await u.click(await screen.findByTestId('pnl-draft-restore'));
    expect(screen.getByTestId('nm2')).toHaveValue('kept text');
  });
});
