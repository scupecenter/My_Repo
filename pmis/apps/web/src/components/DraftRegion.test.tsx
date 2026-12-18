import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { DraftRegion } from './DraftRegion';
import { getDraft } from '@/api/views';
import { renderApp, signIn } from '@/test/utils';

function Page() {
  const [v, setV] = useState('');
  return <DraftRegion id="page" scope="settings"><form onSubmit={(e) => e.preventDefault()}><input data-testid="f" value={v} onChange={(e) => setV(e.target.value)} /><button type="submit">save</button></form></DraftRegion>;
}

describe('DraftRegion (R3-6, server draft)', () => {
  it('keeps what is typed on the server, offers it after a reload, restores it, and a save drops it', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    const a = renderApp(<Page />);
    await u.type(screen.getByTestId('f'), 'abc');
    await waitFor(async () => expect((await getDraft('form.page'))?.payload).toEqual({ f: 'abc' }), { timeout: 4000 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('abc');
    expect(await screen.findByTestId('draft-page-draft-saved')).toHaveTextContent('Draft saved');
    a.unmount();
    renderApp(<Page />);
    expect(await screen.findByTestId('draft-page-found')).toHaveTextContent('unsaved draft from');
    await u.click(await screen.findByTestId('draft-page-restore'));
    expect(screen.getByTestId('f')).toHaveValue('abc');
    await u.click(screen.getByText('save'));
    await waitFor(async () => expect(await getDraft('form.page')).toBeNull());
  });
});
