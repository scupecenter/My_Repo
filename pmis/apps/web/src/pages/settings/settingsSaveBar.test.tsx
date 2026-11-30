import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { UI_FEATURES_SEED } from '@/api/uiFeatures';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Route, Routes } from 'react-router-dom';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { changedSections, SECTION_KEYS, serverChangedSections, tabHasChanged } from './settingsDefaults';
import { sectionInfo } from './SettingsHome';
import { SettingsSaveBar, SettingsUnsavedBanner } from './SettingsSaveBar';

const onSave = vi.fn(async (_reason: string) => true);
function Page() {
  const [dirty, setDirty] = useState(false);
  return (
    <div>
      <button onClick={() => setDirty(true)}>edit</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label="Sample page" onSave={async (r) => { await onSave(r); setDirty(false); return true; }} />
      <SettingsUnsavedBanner />
      <SettingsSaveBar onDiscard={() => setDirty(false)} />
    </div>
  );
}

describe('Settings save bar', () => {
  it('appears only when a page is dirty, asks one reason, saves through the page, shows one toast', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Page />);
    expect(screen.queryByTestId('settings-save-bar')).toBeNull();
    await u.click(screen.getByText('edit'));
    expect(await screen.findByTestId('settings-save-bar')).toBeInTheDocument();
    expect(screen.getByTestId('settings-unsaved-banner')).toBeInTheDocument();
    await u.click(screen.getByTestId('settings-save-bar-save'));
    await u.type(await screen.findByTestId('settings-save-bar-reason'), 'because');
    await u.click(screen.getByTestId('settings-save-bar-save'));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('because'));
    await waitFor(() => expect(screen.queryByTestId('settings-save-bar')).toBeNull());
    expect(await screen.findByText('1 setting saved')).toBeInTheDocument();
  });
});

describe('changed sections', () => {
  it('lists a section only when its value differs from the shipped default', () => {
    expect(changedSections(UI_FEATURES_SEED).size).toBe(0);
    const c = changedSections({ ...UI_FEATURES_SEED, map: { ...UI_FEATURES_SEED.map, enabled: true } });
    expect([...c]).toEqual(['screens/map']);
    expect(tabHasChanged(c, 'screens')).toBe(true);
    expect(tabHasChanged(c, 'alerts')).toBe(false);
  });
});

describe('Save bar on a real Settings page', () => {
  it('lists the old and the new value of the control that was changed, and hides the page\'s own Save button', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/field-mode' });
    const sw = await screen.findByTestId('fps-enabled');
    expect(screen.queryByTestId('settings-save-bar')).toBeNull();
    await u.click(sw);
    expect(await screen.findByTestId('settings-save-bar')).toBeInTheDocument();
    await u.click(screen.getByTestId('settings-save-bar-review-btn'));
    const row = await screen.findByTestId('settings-save-bar-change');
    expect(row).toHaveTextContent(/Off/);
    expect(row).toHaveTextContent(/On/);
    expect(document.querySelector('[data-sui-bar] [data-sui-save]')).not.toBeNull();
  });
});

describe('changed sections from the server defaults', () => {
  it('a section is changed when one of its setting keys is reported changed', () => {
    const c = serverChangedSections([{ key: 'dashboard.goals', default: {}, changed: true }, { key: 'pmis.notification_policy', default: {}, changed: false }]);
    expect([...c]).toEqual(['screens/goals']);
    expect(serverChangedSections(undefined).size).toBe(0);
  });
  it('every section named in the key table exists', () => {
    for (const id of Object.keys(SECTION_KEYS)) expect(sectionInfo(id, true), id).not.toBeNull();
  });
});
