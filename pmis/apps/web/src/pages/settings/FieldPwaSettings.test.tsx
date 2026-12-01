import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Screens > Field mode', () => {
  it('is off by default; the admin turns it on with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    const sw = (await screen.findByTestId('fps-enabled')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    fireEvent.change(screen.getByTestId('fps-max_queue'), { target: { value: '30' } });
    await u.click(screen.getByTestId('fps-save'));
    await u.type(await screen.findByTestId('fps-dialog-reason'), 'site teams pilot');
    await u.click(screen.getByTestId('fps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fps-save')).toBeDisabled());
    expect((screen.getByTestId('fps-enabled') as HTMLInputElement).checked).toBe(true);
  });

  it('chooses whether Field mode shows the distance to each site, and in which unit (N-099)', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    const sw = (await screen.findByTestId('fps-show-distance')) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    expect((screen.getByTestId('fps-distance-unit') as HTMLSelectElement).value).toBe('km');
    const u = userEvent.setup();
    fireEvent.change(screen.getByTestId('fps-distance-unit'), { target: { value: 'mi' } });
    expect((screen.getByTestId('fps-distance-unit') as HTMLSelectElement).value).toBe('mi');
    await u.click(sw);
    expect((screen.getByTestId('fps-distance-unit') as HTMLSelectElement).value).toBe('mi');
    await u.click(screen.getByTestId('fps-save'));
    await u.type(await screen.findByTestId('fps-dialog-reason'), 'imperial team');
    await u.click(screen.getByTestId('fps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fps-save')).toBeDisabled());
    expect((screen.getByTestId('fps-show-distance') as HTMLInputElement).checked).toBe(false);
    expect((screen.getByTestId('fps-distance-unit') as HTMLSelectElement).value).toBe('mi');
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    expect(await screen.findByTestId('fps-read-only')).toBeInTheDocument();
  });

  it('the comments queue switch is off by default and saves on (WH-5)', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    const sw = (await screen.findByTestId('fps-comments-outbox')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('fps-save'));
    await u.type(await screen.findByTestId('fps-dialog-reason'), 'comments from site');
    await u.click(screen.getByTestId('fps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fps-save')).toBeDisabled());
    expect((screen.getByTestId('fps-comments-outbox') as HTMLInputElement).checked).toBe(true);
  });

  it('the receiving queue switch is off by default and saves on (WH-5)', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    const sw = (await screen.findByTestId('fps-receiving-outbox')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('fps-save'));
    await u.type(await screen.findByTestId('fps-dialog-reason'), 'receiving from site');
    await u.click(screen.getByTestId('fps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fps-save')).toBeDisabled());
    expect((screen.getByTestId('fps-receiving-outbox') as HTMLInputElement).checked).toBe(true);
  });

  it('the equipment queue switch is off by default and saves on (WH-5)', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/field-mode' });
    const sw = (await screen.findByTestId('fps-equipment-outbox')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('fps-save'));
    await u.type(await screen.findByTestId('fps-dialog-reason'), 'equipment from site');
    await u.click(screen.getByTestId('fps-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('fps-save')).toBeDisabled());
    expect((screen.getByTestId('fps-equipment-outbox') as HTMLInputElement).checked).toBe(true);
  });
});
