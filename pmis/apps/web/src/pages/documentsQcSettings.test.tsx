import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import type { DocumentsQcSettings } from '@/api/qc';
import { App } from '@/App';
import { resetQcMocks } from '@/mocks/handlers.qc';
import { renderApp, signIn } from '@/test/utils';

/** SET-DEEP-8: Settings > Documents > Photo and QC rules edits the EXIF tolerance (qc.exif_tolerance_hours) and the new-version inheritance of /settings/documents-qc. */
beforeEach(() => resetQcMocks());
afterEach(() => cleanup());

describe('SET-DEEP-8 photo and QC rules', () => {
  it('shows the saved values, refuses a value outside 0 to 168 and saves with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/documents/qc' });
    const hours = await screen.findByTestId('dqc-exif-hours');
    expect(hours).toHaveValue(24);
    const u = userEvent.setup();
    await u.clear(hours); await u.type(hours, '200');
    expect(screen.getByTestId('dqc-exif-bad')).toBeInTheDocument();
    expect(screen.getByTestId('dqc-save')).toBeDisabled();
    await u.clear(hours); await u.type(hours, '48');
    await u.click(screen.getByTestId('dqc-save'));
    await u.type(await screen.findByLabelText(/reason/i), 'camera clocks drift');
    await u.click(screen.getByRole('button', { name: /save|confirm/i }));
    await waitFor(async () => expect((await api.get<DocumentsQcSettings>('/settings/documents-qc')).exif_tolerance_hours).toBe(48));
  });
});
