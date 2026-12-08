import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { collectDraft, formDraftKey, restoreDraft } from './formDraft';
import { getDraft } from '@/api/views';
import { FormDialog } from '@/components/FormDialog';
import { renderApp, signIn } from '@/test/utils';

describe('form drafts (server side, P10/Q115)', () => {
  it('collects text fields, never password fields, and builds a drafts-API key', () => {
    document.body.innerHTML = '<div id="r"><input data-testid="a" value="hello"/><input type="password" data-testid="p" value="secret"/><textarea data-testid="t">note</textarea></div>';
    expect(collectDraft(document.getElementById('r')!)).toEqual({ a: 'hello', t: 'note' });
    expect(formDraftKey('settings.sla/rules x')).toBe('form.settings.sla_rules_x');
  });
  it('restores into a controlled input', () => {
    function C() { const [v, setV] = useState(''); return <div data-testid="c"><input data-testid="x" value={v} onChange={(e) => setV(e.target.value)} /><span data-testid="out">{v}</span></div>; }
    render(<C />);
    expect(restoreDraft(screen.getByTestId('c'), { x: 'back' })).toBe(1);
    expect(screen.getByTestId('out')).toHaveTextContent('back');
  });
  it('a dialog saves its draft on the server (never in localStorage) and offers it again', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    function D() {
      const [open, setOpen] = useState(true); const [name, setName] = useState('');
      return <FormDialog open={open} onClose={() => setOpen(false)} title="T" testid="dlg" withReason={false} onSubmit={() => undefined}><input data-testid="nm" value={name} onChange={(e) => setName(e.target.value)} /></FormDialog>;
    }
    const first = renderApp(<D />);
    await u.type(screen.getByTestId('nm'), 'abc');
    await waitFor(async () => expect((await getDraft('form.dlg'))?.payload).toEqual({ nm: 'abc' }), { timeout: 4000 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('abc');
    first.unmount();
    renderApp(<D />);
    await u.click(await screen.findByTestId('dlg-draft-restore'));
    expect(screen.getByTestId('nm')).toHaveValue('abc');
  });
  it('an inline panel saves its draft on the server, shows when it was saved, offers it again with the time and restores it', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    function P() { const [v, setV] = useState(''); return <FormDialog inline open onClose={() => undefined} title="P" testid="pnl" withReason={false} onSubmit={() => undefined}><input data-testid="nm2" value={v} onChange={(e) => setV(e.target.value)} /></FormDialog>; }
    const first = renderApp(<P />);
    await u.type(screen.getByTestId('nm2'), 'kept text');
    await waitFor(async () => expect((await getDraft('form.pnl'))?.payload).toEqual({ nm2: 'kept text' }), { timeout: 4000 });
    expect(await screen.findByTestId('pnl-draft-saved')).toHaveTextContent('Draft saved');
    expect(JSON.stringify({ ...localStorage })).not.toContain('kept text');
    first.unmount();
    renderApp(<P />);
    expect(await screen.findByTestId('pnl-draft')).toHaveTextContent('unsaved draft from');
    await u.click(await screen.findByTestId('pnl-draft-restore'));
    expect(screen.getByTestId('nm2')).toHaveValue('kept text');
  });
});
