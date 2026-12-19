import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRegisterLinks } from '@/mocks/handlers.registerLinks';
import { renderApp, signIn } from '@/test/utils';
import { RegisterLinksPanel } from './RegisterLinksPanel';

const page = () => renderApp(<Routes><Route path="/x" element={<RegisterLinksPanel />} /></Routes>, { route: '/x' });
const DUP = '00000000-0000-4000-8000-0000000000d1';
beforeEach(() => resetRegisterLinks());

describe('re-pointing merged links (1662)', () => {
  it('previews, applies the previewed count with a reason, then restores the batch', async () => {
    await signIn('pm');
    page();
    await userEvent.type(await screen.findByTestId('repoint-register'), 'procurement');
    await userEvent.type(screen.getByTestId('repoint-duplicate'), DUP);
    await userEvent.click(screen.getByTestId('repoint-preview'));
    expect(await screen.findByTestId('repoint-preview-result')).toHaveTextContent('2');
    await userEvent.click(screen.getByTestId('repoint-apply'));
    const dlg = await screen.findByTestId('repoint-apply-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'merge cleanup');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    const restore = await screen.findByTestId('repoint-restore-00000000-0000-4000-8000-0000000000b1');
    await userEvent.click(restore);
    const d2 = await screen.findByTestId('repoint-restore-dialog');
    await userEvent.type(within(d2).getByRole('textbox'), 'undo it');
    await userEvent.click(within(d2).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('repoint-restore-00000000-0000-4000-8000-0000000000b1')).toBeNull());
  });

  it('says so when the record is not a merged duplicate, and is absent for a user who is not an admin', async () => {
    await signIn('pm');
    const v = page();
    await userEvent.type(await screen.findByTestId('repoint-register'), 'procurement');
    await userEvent.type(screen.getByTestId('repoint-duplicate'), '00000000-0000-4000-8000-0000000000ff');
    await userEvent.click(screen.getByTestId('repoint-preview'));
    expect(await screen.findByTestId('repoint-refused')).toBeInTheDocument();
    v.unmount();
    await signIn('engineer');
    page();
    await screen.findByTestId('register-links-panel');
    expect(screen.queryByTestId('link-repoint-card')).toBeNull();
  });
});
