import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { renderApp, signIn } from '@/test/utils';
import { SnagTypes } from './SnagTypes';

const page = () => renderApp(<Routes><Route path="/x" element={<SnagTypes />} /></Routes>, { route: '/x' });

/** Audit 0.15.4104: the snag-type catalogue (Q132) had an admin API but no screen. */
describe('Snag types settings (0.15.4104)', () => {
  it('lists every type, hidden ones included, and edits one with a reason', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    expect(await screen.findByTestId('st-row-QC_GENERAL')).toBeInTheDocument();
    expect(screen.getByTestId('st-row-CRACK')).toBeInTheDocument();
    await u.click(screen.getByTestId('st-edit-CRACK'));
    const dlg = await screen.findByTestId('st-dialog');
    expect(within(dlg).queryByTestId('st-code')).toBeNull();
    expect(within(dlg).getByTestId('st-name-en')).toHaveValue('Concrete crack');
    await u.clear(within(dlg).getByTestId('st-min-count'));
    await u.type(within(dlg).getByTestId('st-min-count'), '3');
    await u.click(within(dlg).getByTestId('st-active'));
    await u.type(within(dlg).getByTestId('st-dialog-reason'), 'three photos and hide it');
    await u.click(within(dlg).getByTestId('st-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('st-photos-CRACK')).toHaveTextContent('3 min'));
    expect(screen.getByTestId('st-row-CRACK')).toHaveTextContent('Hidden');
  }, 30_000);

  it('adds a type, which starts active', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    page();
    await screen.findByTestId('snag-types');
    await u.click(screen.getByTestId('st-add'));
    const dlg = await screen.findByTestId('st-dialog');
    await u.type(within(dlg).getByTestId('st-code'), 'WELD');
    await u.type(within(dlg).getByTestId('st-name-en'), 'Weld defect');
    await u.type(within(dlg).getByTestId('st-name-ar'), 'عيب لحام');
    await u.selectOptions(within(dlg).getByTestId('st-stream'), 'TE');
    // a missing reason is refused with a message (the submit stays enabled)
    await u.click(within(dlg).getByTestId('st-dialog-submit'));
    expect(await within(dlg).findByTestId('st-dialog-reason-error')).toBeInTheDocument();
    await u.type(within(dlg).getByTestId('st-dialog-reason'), 'new weld checks');
    await u.click(within(dlg).getByTestId('st-dialog-submit'));
    expect(await screen.findByTestId('st-row-WELD')).toHaveTextContent('Weld defect');
    expect(screen.getByTestId('st-row-WELD')).toHaveTextContent('TE');
  }, 30_000);

  it('has English and Arabic wording', () => {
    for (const k of ['title', 'note', 'add', 'edit', 'code', 'name_en', 'stream', 'blocking', 'photos', 'active', 'hidden', 'saved']) {
      expect((en.snagTypes as Record<string, string>)[k]).toBeTruthy();
      expect((ar.snagTypes as Record<string, string>)[k]).toBeTruthy();
    }
  });
});
