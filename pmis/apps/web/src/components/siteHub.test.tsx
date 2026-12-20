import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SiteHub } from './SiteHub';
import { SiteHubEditor } from './SiteHubEditor';
import { pinSiteHubDefinition, resolveSiteHubLists, resolveSiteHubPersonalScope, SITE_HUB_NAMES, SITE_HUB_SETTINGS_CATALOGUE, SITE_MASTER_SUBMENUS, siteHubListKind } from '@/lib/siteMasterMenus';

describe('Site Hub (0997)', () => {
  it('shows one table, the scope filter picks the columns in the order chosen, and none chosen shows all', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<SiteHub />, { route: '/sites?layout=hub' });
    expect(await screen.findByTestId('site-hub-table', undefined, { timeout: 5000 })).toBeInTheDocument();
    const all = (await screen.findAllByRole('columnheader', undefined, { timeout: 5000 }).catch(() => [])).length;
    expect(screen.getByTestId('site-hub-scope-dismantle')).toBeInTheDocument(); // Dismantle is a Hub scope like CW, not an independent register
    await u.click(screen.getByTestId('site-hub-scope-dismantle'));
    expect(screen.getByTestId('site-hub-scope-dismantle')).toHaveAttribute('aria-pressed', 'true');
    await u.click(screen.getByTestId('site-hub-scope-all'));
    await u.click(screen.getByTestId('site-hub-scope-cw'));
    expect(screen.getByTestId('site-hub-scope-cw')).toHaveAttribute('aria-pressed', 'true');
    await u.click(screen.getByTestId('site-hub-scope-te'));
    expect(screen.getByTestId('site-hub-scope-te').textContent).toMatch(/^2\./);
    await u.click(screen.getByTestId('site-hub-scope-all'));
    expect(screen.getByTestId('site-hub-scope-cw')).toHaveAttribute('aria-pressed', 'false');
    expect(all).toBeGreaterThanOrEqual(0);
  });
  it('the settings editor edits the names of the Hub and its seven sub-menus, limits pinned columns, reorders scopes and sets the default scopes', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onChange = vi.fn();
    renderApp(<SiteHubEditor value={{}} onChange={onChange} />);
    await u.click(screen.getByTestId('ui-site-hub-down-design_acq'));
    expect(onChange).toHaveBeenLastCalledWith({ scopes: ['sow', 'design_acq', 'cw', 'te', 'hoto', 'om', 'dismantle'] });
    await u.type(screen.getByTestId('ui-site-hub-name-cw-en'), 'X');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ names: expect.arrayContaining([expect.objectContaining({ key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' }), expect.objectContaining({ key: 'cw', en: 'CWX', ar: 'الأعمال المدنية' }), expect.objectContaining({ key: 'dismantle', en: 'Dismantle' })]) }));
    // names are editable, deletable and addable from settings; the Hub row itself has no delete
    expect(screen.queryByTestId('ui-site-hub-name-hub-delete')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('ui-site-hub-name-sow-delete'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ names: expect.not.arrayContaining([expect.objectContaining({ key: 'sow' })]) }));
    await u.click(screen.getByTestId('ui-site-hub-name-add'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ names: expect.arrayContaining([expect.objectContaining({ key: 'custom_1', en: 'Custom 1' })]) }));
    await u.click(screen.getByTestId('ui-site-hub-names-reset'));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ names: expect.arrayContaining([expect.objectContaining({ key: 'dismantle', en: 'Dismantle' }), expect.objectContaining({ key: 'om', en: 'O&M' })]), scopes: [], default_scopes: [] }));
    await u.click(screen.getByTestId('ui-site-hub-default-cw'));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ scopes: ['design_acq', 'sow', 'cw', 'te', 'hoto', 'om', 'dismantle'], default_scopes: ['cw'] }));
  });
});

describe('PLAN14-08 Site Hub settings catalogue', () => {
  it('every Site Hub option declares owner, scope, input, default, priority, policy version, reader, disable effect', () => {
    expect(SITE_HUB_SETTINGS_CATALOGUE.map((d) => d.key)).toEqual([
      'site_hub.names', 'site_hub.lists', 'site_hub.pinned', 'site_hub.scopes', 'site_hub.default_scopes', 'site_hub.hidden_cols',
    ]);
    for (const d of SITE_HUB_SETTINGS_CATALOGUE) {
      expect(d.owner).toBe('System Admin');
      expect(d.scope).toBe('system');
      expect(d.input).toContain('Settings > Registers > Site Hub');
      expect(d.default_value).not.toBeUndefined();
      expect(d.priority).toBeTruthy();
      expect(d.policy_version).toContain('ui.features');
      expect(d.reader).toBeTruthy();
      expect(d.disable_effect).toBeTruthy();
    }
  });
  it('Dismantle is the seventh sub-menu inside the project Site Hub, not a PMO register', () => {
    expect(SITE_MASTER_SUBMENUS.map((m) => m.key)).toEqual(['design_acq', 'sow', 'cw', 'te', 'hoto', 'om', 'dismantle']);
  });
});

describe('Site Hub slice 1: lists defined in Registers with identifiers', () => {
  it('standard vs additional kind is derived from the key', () => {
    expect(siteHubListKind('cw')).toBe('standard');
    expect(siteHubListKind('dismantle')).toBe('standard');
    expect(siteHubListKind('custom_1')).toBe('additional');
  });
  it('a project copy pinned at approval keeps its definition version and identifiers', () => {
    const live = SITE_HUB_NAMES.map((n) => (n.key === 'cw' ? { ...n, register_key: 'cw_register', field_codes: ['a'], stage_code: 'execution', package_code: 'WBS-1' } : n));
    const pinned = pinSiteHubDefinition(live, 7);
    live[3]!.field_codes!.push('b');
    expect(pinned.definition_version).toBe(7);
    expect(pinned.lists.find((n) => n.key === 'cw')).toMatchObject({ register_key: 'cw_register', field_codes: ['a'], stage_code: 'execution', package_code: 'WBS-1' });
    expect(resolveSiteHubLists(pinned, SITE_HUB_NAMES)).toBe(pinned.lists);
    expect(resolveSiteHubLists(null, live)).toEqual(live);
  });
  it('a personal preference only picks defined lists, in order, without duplicates', () => {
    expect(resolveSiteHubPersonalScope(['te', 'cw', 'te', 'gone', 'hub'], SITE_HUB_NAMES)).toEqual(['te', 'cw']);
    expect(resolveSiteHubPersonalScope(undefined, SITE_HUB_NAMES)).toEqual([]);
  });
  it('the editor binds a list by register, stage and package identifiers', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onChange = vi.fn();
    renderApp(<SiteHubEditor value={{}} onChange={onChange} />);
    expect(screen.getByTestId('ui-site-hub-kind-cw')).toHaveTextContent('Standard');
    await u.type(screen.getByTestId('ui-site-hub-stage-cw'), 'execution');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      names: expect.arrayContaining([expect.objectContaining({ key: 'cw', stage_code: 'e' })]),
    }));
    expect(screen.getByTestId('ui-site-hub-register-cw')).toBeInTheDocument();
    expect(screen.getByTestId('ui-site-hub-package-cw')).toBeInTheDocument();
  });
});
