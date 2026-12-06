import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { seedChecklistSubs } from '@/mocks/handlers.dashboard';
import { InterfaceSettings } from '@/pages/settings/InterfaceSettings';
import { renderApp, signIn } from '@/test/utils';
import { RecordChecklistPanel } from './RecordChecklist';

const SNAG = '00000000-0000-4000-8000-0000000000d4';
const LINKED = [
  { link_type: 'register_field', link_name_en: 'Raised from', link_name_ar: 'منبثق عن', kind: 'task', id: '00000000-0000-4000-8000-0000000000e1', label: 'A1 Install', state: 'approved', href: '/tasks/e1' },
  { link_type: 'register_field', link_name_en: 'Raised from', link_name_ar: 'منبثق عن', kind: 'task', id: '00000000-0000-4000-8000-0000000000e2', label: 'A2 Test', state: 'open', href: '/tasks/e2' },
  { link_type: 'other', link_name_en: 'Other', link_name_ar: 'آخر', kind: 'task', id: '00000000-0000-4000-8000-0000000000e3', label: 'Not listed', state: 'approved', href: null },
];

/** UX-6 step 2: the linked records of the types listed in Settings > Screens count as sub-items; done follows their state. */
describe('Checklist sub-items from record links', () => {
  it('shows nothing until Settings lists a link type, then counts the linked records', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    seedChecklistSubs('snag', SNAG, LINKED);
    const first = renderApp(<RecordChecklistPanel kind="snag" entityId={SNAG} />, { locale: 'en' });
    expect(await screen.findByTestId('rchk-none')).toBeInTheDocument();
    expect(screen.queryByTestId('rchk-sub')).toBeNull();
    first.unmount();

    renderApp(<Routes><Route path="/x" element={<InterfaceSettings />} /></Routes>, { route: '/x' });
    await u.click(await screen.findByTestId('ui-checklists-sub-register_field'));
    await u.click(screen.getByTestId('ui-save'));
    await u.type(await screen.findByTestId('ui-dialog-reason'), 'Count linked tasks');
    await u.click(screen.getByTestId('ui-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ui-dialog')).not.toBeInTheDocument());

    renderApp(<RecordChecklistPanel kind="snag" entityId={SNAG} />, { locale: 'en' });
    await waitFor(() => expect(screen.getByTestId('rchk-count')).toHaveTextContent('1 of 2 done (50%)'));
    expect(screen.getByTestId('rchk-sub-state-00000000-0000-4000-8000-0000000000e1')).toHaveTextContent('approved');
    expect(screen.queryByText('Not listed')).toBeNull();
  });
});
