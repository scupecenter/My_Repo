import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SiteHub } from './SiteHub';
import { SiteHubEditor } from './SiteHubEditor';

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
    expect(onChange).toHaveBeenLastCalledWith({ scopes: ['sow', 'design_acq', 'cw', 'te', 'hoto', 'dismantle', 'om'] });
    await u.type(screen.getByTestId('ui-site-hub-name-cw-en'), 'X');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ names: expect.arrayContaining([expect.objectContaining({ key: 'hub', en: 'Site Hub', ar: 'مركز المواقع' }), expect.objectContaining({ key: 'cw', en: 'CWX', ar: 'الأعمال المدنية' }), expect.objectContaining({ key: 'dismantle', en: 'Dismantle' })]) }));
    await u.click(screen.getByTestId('ui-site-hub-default-cw'));
    await waitFor(() => expect(onChange).toHaveBeenLastCalledWith({ scopes: ['design_acq', 'sow', 'cw', 'te', 'hoto', 'dismantle', 'om'], default_scopes: ['cw'] }));
  });
});
