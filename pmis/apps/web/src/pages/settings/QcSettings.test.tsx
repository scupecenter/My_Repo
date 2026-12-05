import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SETTINGS_TABS } from './Settings';
import { DocumentsQc } from './DocumentsQc';
import { SnagSeverities } from './SnagSeverities';

const T = 20_000;

describe('C3-06 QC settings screens', () => {
  it('the two screens are listed in Settings', () => {
    expect(SETTINGS_TABS.find((x) => x.key === 'registers')?.sections.map((s) => s.key)).toContain('snag-severities');
    expect(SETTINGS_TABS.find((x) => x.key === 'documents')?.sections.map((s) => s.key)).toContain('qc');
  });

  it('snag severities: the catalogue edits and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<SnagSeverities />);
    expect(await screen.findByTestId('ss-row-CRITICAL', undefined, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByTestId('ss-row-MAJOR')).toBeInTheDocument();
    expect(screen.getByTestId('ss-row-MINOR')).toBeInTheDocument();
    await userEvent.clear(screen.getByTestId('ss-name-en-MAJOR'));
    await userEvent.type(screen.getByTestId('ss-name-en-MAJOR'), 'Major (renamed)');
    await userEvent.click(screen.getByTestId('ss-save'));
    const dlg = await screen.findByTestId('ss-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Renaming the MAJOR severity');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('ss-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('ss-row-MAJOR')).toBeInTheDocument();
  }, T);

  it('documents QC: the tolerance edits and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<DocumentsQc />);
    const tol = await screen.findByTestId('dq-tolerance', undefined, { timeout: 5000 });
    expect(tol).toHaveValue(24);
    await userEvent.clear(tol);
    await userEvent.type(tol, '12');
    await userEvent.click(screen.getByTestId('dq-save'));
    const dlg = await screen.findByTestId('dq-dialog');
    await userEvent.type(within(dlg).getByRole('textbox'), 'Tightening the EXIF tolerance');
    await userEvent.click(within(dlg).getByRole('button', { name: /save|confirm|submit|حفظ|تأكيد/i }));
    await waitFor(() => expect(screen.queryByTestId('dq-dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('dq-tolerance')).toHaveValue(12);
  }, T);
});
