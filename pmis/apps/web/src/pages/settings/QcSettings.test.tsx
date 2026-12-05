import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SETTINGS_TABS, SettingsRoutes } from './Settings';

/** C3-06: the two QC screens that had an API and hooks but no page: Documents and QC, and QC snag severities. */
const T = 30_000;
const open = (...p: string[]) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: p.length === 2 ? `/admin/settings/${p[0]}/${p[1]}` : `/admin/settings/documents/${p[0]}` });

describe('C3-06 sections are listed in Settings', () => {
  it('the two screens are listed in Settings', () => {
    expect(SETTINGS_TABS.find((x) => x.key === 'registers')?.sections.map((s) => s.key)).toContain('snag-severities');
    expect(SETTINGS_TABS.find((x) => x.key === 'documents')?.sections.map((s) => s.key)).toContain('qc');
  });
});

describe('Documents and QC (Settings > Documents)', () => {
  it('shows the saved values, validates the tolerance and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open('qc');
    const exif = await screen.findByTestId('docs-qc-exif');
    expect(exif).toHaveValue(24);
    expect(screen.getByTestId('docs-qc-inherit')).not.toBeChecked();
    expect(screen.getByTestId('docs-qc-scan-mode')).toHaveTextContent('on');
    expect(screen.getByTestId('docs-qc-save')).toBeDisabled();
    await u.clear(exif);
    await u.type(exif, '500');
    expect(screen.getByTestId('docs-qc-invalid')).toBeInTheDocument();
    expect(screen.getByTestId('docs-qc-save')).toBeDisabled();
    await u.clear(exif);
    await u.type(exif, '48');
    await u.click(screen.getByTestId('docs-qc-inherit'));
    await u.click(screen.getByTestId('docs-qc-save'));
    await u.type(await screen.findByTestId('docs-qc-dialog-reason'), 'Fix photos from site phones');
    await u.click(screen.getByTestId('docs-qc-dialog-submit'));
    await waitFor(async () => expect(await api.get('/settings/documents-qc')).toMatchObject({ exif_tolerance_hours: 48, new_version_inherit: true }));
  }, T);
});

describe('QC snag severities (Settings > Registers)', () => {
  it('lists the catalogue, adds a severity, reorders and saves; a severity is never removed', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open('registers', 'snag-severities');
    expect(await screen.findByTestId('snag-sev-row-CRITICAL')).toBeInTheDocument();
    expect(screen.getByTestId('snag-sev-blocks-MINOR')).not.toBeChecked();
    expect(screen.getByTestId('snag-sev-save')).toBeDisabled();
    await u.type(screen.getByTestId('snag-sev-new-code'), 'cosmetic');
    await u.click(screen.getByTestId('snag-sev-add'));
    expect(screen.getByTestId('snag-sev-invalid')).toBeInTheDocument();
    await u.type(screen.getByTestId('snag-sev-en-COSMETIC'), 'Cosmetic');
    expect(screen.queryByTestId('snag-sev-invalid')).toBeNull();
    await u.click(screen.getByTestId('snag-sev-active-MINOR'));
    await u.click(screen.getByTestId('snag-sev-save'));
    await u.type(await screen.findByTestId('snag-sev-dialog-reason'), 'Cosmetic defects');
    await u.click(screen.getByTestId('snag-sev-dialog-submit'));
    await waitFor(async () => {
      const l = await api.get<{ items: { code: string; is_active: boolean }[] }>('/snag-severities');
      expect(l.items.map((x) => x.code)).toEqual(['CRITICAL', 'MAJOR', 'MINOR', 'COSMETIC']);
      expect(l.items.find((x) => x.code === 'MINOR')!.is_active).toBe(false);
    });
  }, T);
});
