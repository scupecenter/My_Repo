import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { ChangePreviewProvider, PREVIEW_KEY } from '@/components/ChangePreview';
import { diffLeaves } from '@/lib/changeDiff';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { SettingsRoutes } from './Settings';

describe('Settings change preview (spec settings-change-preview)', () => {
  it('diffs only the keys of the new body and never shows reason or version', () => {
    expect(diffLeaves({ weekday: 4, version: 1, extra: 1 }, { weekday: 0, reason: 'x', version: 1 })).toEqual([{ path: 'weekday', before: 4, after: 0 }]);
    expect(diffLeaves({ a: { b: 1, c: 2 } }, { a: { b: 1, c: 3 } })).toEqual([{ path: 'a.c', before: 2, after: 3 }]);
    expect(diffLeaves({ list: [1, 2] }, { list: [1, 2] })).toEqual([]);
    expect(diffLeaves({ rows: [{ x: 1 }] }, { rows: [{ x: 1 }, { x: 2 }] })).toEqual([{ path: 'rows[1].x', before: undefined, after: 2 }]);
  });

  it('shows what changes before the save; Back keeps the old value, Save the change applies it', async () => {
    await signIn('pm');
    localStorage.setItem(PREVIEW_KEY, 'on');
    const u = userEvent.setup();
    renderApp(<ChangePreviewProvider><Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes></ChangePreviewProvider>, { route: '/admin/settings/dashboard' });
    await pickSelect(u, await screen.findByTestId('snapshot-schedule-weekday', {}, { timeout: 8000 }), '0');
    await u.click(screen.getByTestId('snapshot-schedule-save'));
    await u.type(await screen.findByTestId('snapshot-schedule-dialog-reason'), 'Owner moved the snapshot to Sunday');
    await u.click(screen.getByTestId('snapshot-schedule-dialog-submit'));
    expect(await screen.findByTestId('change-preview-row-weekday')).toHaveTextContent('4');
    await u.click(screen.getByTestId('change-preview-back'));
    expect(await screen.findByTestId('snapshot-schedule-dialog-error')).toHaveTextContent('Not saved.');
    expect(screen.getByTestId('snapshot-schedule-version')).toHaveTextContent('0');
    await u.click(screen.getByTestId('snapshot-schedule-dialog-submit'));
    await u.click(await screen.findByTestId('change-preview-confirm'));
    await waitFor(() => expect(screen.getByTestId('snapshot-schedule-version')).toHaveTextContent('1'));
  }, 45_000);

  it('the personal switch turns the preview off', async () => {
    await signIn('pm');
    localStorage.setItem(PREVIEW_KEY, 'off');
    const u = userEvent.setup();
    renderApp(<ChangePreviewProvider><Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes></ChangePreviewProvider>, { route: '/admin/settings/dashboard' });
    expect(await screen.findByTestId('change-preview-switch', {}, { timeout: 8000 })).not.toBeChecked();
    await pickSelect(u, await screen.findByTestId('snapshot-schedule-weekday', {}, { timeout: 8000 }), '2');
    await u.click(screen.getByTestId('snapshot-schedule-save'));
    await u.type(await screen.findByTestId('snapshot-schedule-dialog-reason'), 'Owner moved the snapshot');
    await u.click(screen.getByTestId('snapshot-schedule-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('snapshot-schedule-version')).toHaveTextContent('1'));
    expect(screen.queryByTestId('change-preview')).toBeNull();
  }, 45_000);
});
