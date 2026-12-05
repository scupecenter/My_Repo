import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { RecordChecklistPanel } from './RecordChecklist';

const SNAG = '00000000-0000-4000-8000-0000000000c3';

/** UX-6 step 1: the checklist of a snag with its roll-up percent. */
describe('RecordChecklistPanel', () => {
  it('adds two items, ticks one and shows the derived percent', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<RecordChecklistPanel kind="snag" entityId={SNAG} />, { locale: 'en' });
    expect(await screen.findByTestId('rchk-none')).toBeInTheDocument();
    for (const l of ['Photo taken', 'Cable tidy']) {
      await u.type(screen.getByTestId('rchk-label'), l);
      await u.click(screen.getByTestId('rchk-add'));
      await screen.findByText(l);
    }
    const box = screen.getByText('Photo taken').closest('li')!.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await u.click(box);
    await waitFor(() => expect(screen.getByTestId('rchk-count')).toHaveTextContent('1 of 2 done (50%)'));
  });

  it('a reader without the edit right sees the list but no add form', async () => {
    await signIn('auditor');
    renderApp(<RecordChecklistPanel kind="register_record" entityId={SNAG} />, { locale: 'ar' });
    expect(await screen.findByTestId('record-checklist')).toBeInTheDocument();
    expect(screen.queryByTestId('rchk-label')).toBeNull();
  });
});
