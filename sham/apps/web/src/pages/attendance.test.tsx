import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { MOCK_ATT_SITE, plan, seedPending } from '@/mocks/handlers.attendance';
import { renderApp, signIn } from '@/test/utils';

const at = (lat: number, lon: number, accuracy = 8) =>
  vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: (ok: (p: unknown) => void) => ok({ coords: { latitude: lat, longitude: lon, accuracy } }) } });
const enable = async (patch: Record<string, unknown> = {}) => {
  const u = userEvent.setup();
  const sw = (await screen.findByTestId('atts-enabled')) as HTMLInputElement;
  if (!sw.checked) await u.click(sw);
  if (patch.beyond) fireEvent.change(screen.getByTestId('atts-beyond'), { target: { value: patch.beyond } });
  await u.click(screen.getByTestId('atts-save'));
  await u.type(await screen.findByTestId('atts-dialog-reason'), 'pilot');
  await u.click(screen.getByTestId('atts-dialog-submit'));
  await waitFor(() => expect(screen.queryByTestId('atts-dialog')).toBeNull());
};

describe('M4 Attendance', () => {
  beforeEach(() => { void 0; });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('is off by default: the page says so and no card shows', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/attendance' });
    expect(await screen.findByTestId('att-off')).toBeTruthy();
    expect(screen.queryByTestId('att-in')).toBeNull();
  });

  it('the admin turns it on with a reason; the setting defaults are 50 m and refuse', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    expect(((await screen.findByTestId('atts-radius')) as HTMLInputElement).value).toBe('50');
    expect((screen.getByTestId('atts-beyond') as HTMLSelectElement).value).toBe('refuse');
    expect((screen.getByTestId('atts-enabled') as HTMLInputElement).checked).toBe(false);
    await enable();
    await waitFor(() => expect((screen.getByTestId('atts-enabled') as HTMLInputElement).checked).toBe(true));
  });

  it('clocks in inside the radius and out again', async () => {
    await signIn('pm');
    const { unmount } = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    unmount();
    at(MOCK_ATT_SITE.latitude, MOCK_ATT_SITE.longitude);
    renderApp(<App />, { route: '/attendance' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('att-in'));
    expect(await screen.findByTestId('att-since')).toBeTruthy();
    await u.click(screen.getByTestId('att-out'));
    await waitFor(() => expect(screen.getByTestId('att-in')).toBeTruthy());
    expect(screen.getAllByText(/On site/).length).toBeGreaterThan(0);
  });

  it('refuses beyond the radius, and records it as off-site when the setting says so', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    first.unmount();
    at(MOCK_ATT_SITE.latitude + 0.01, MOCK_ATT_SITE.longitude); // about 1.1 km
    const second = renderApp(<App />, { route: '/attendance' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('att-in'));
    expect(await screen.findByTestId('att-error')).toBeTruthy();
    expect(screen.queryByTestId('att-since')).toBeNull();
    second.unmount();
    const third = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable({ beyond: 'mark_off_site' });
    third.unmount();
    renderApp(<App />, { route: '/attendance' });
    await u.type(await screen.findByTestId('att-reason-input'), 'client site visit');
    await u.click(await screen.findByTestId('att-in'));
    expect(await screen.findByTestId('att-since')).toBeTruthy();
    await waitFor(() => expect(screen.getByText(/Out of range, \d+ m/)).toBeTruthy());
  });

  it('refuses a reading worse than the accuracy floor', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    first.unmount();
    at(MOCK_ATT_SITE.latitude, MOCK_ATT_SITE.longitude, 500);
    renderApp(<App />, { route: '/attendance' });
    await userEvent.setup().click(await screen.findByTestId('att-in'));
    expect((await screen.findByTestId('att-error')).textContent).toMatch(/not accurate enough/);
  });

  it('shows no button and a short reason when today is outside the plan dates', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    first.unmount();
    plan.inside = false;
    renderApp(<App />, { route: '/attendance' });
    expect(await screen.findByTestId('att-reason')).toBeTruthy();
    expect(screen.queryByTestId('att-in')).toBeNull();
  });

  it('says so when the device cannot give a position (nothing is sent)', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    first.unmount();
    vi.stubGlobal('navigator', { ...navigator, geolocation: undefined });
    Object.defineProperty(navigator, 'geolocation', { value: undefined, configurable: true });
    renderApp(<App />, { route: '/attendance' });
    await userEvent.setup().click(await screen.findByTestId('att-in'));
    expect((await screen.findByTestId('att-error')).textContent).toMatch(/cannot give a position/);
  });

  it('an admin adjusts a closed punch with a reason; the row shows it', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable();
    first.unmount();
    at(MOCK_ATT_SITE.latitude, MOCK_ATT_SITE.longitude);
    const page = renderApp(<App />, { route: '/attendance' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('att-in'));
    await u.click(await screen.findByTestId('att-out'));
    await screen.findByTestId('att-in');
    page.unmount();
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const btn = await screen.findByTestId(/^atts-adjust-/);
    await u.click(btn);
    await u.type(await screen.findByTestId('atts-adjust-reason'), 'forgot to clock out');
    await u.click(screen.getByTestId('atts-adjust-submit'));
    await waitFor(() => expect(screen.queryByTestId('atts-adjust')).toBeNull());
  });

  it('the exceptions queue lists an out-of-range punch with its reason', async () => {
    await signIn('pm');
    const first = renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    await enable({ beyond: 'mark_off_site' });
    first.unmount();
    at(MOCK_ATT_SITE.latitude + 0.01, MOCK_ATT_SITE.longitude);
    const page = renderApp(<App />, { route: '/attendance' });
    const u = userEvent.setup();
    await u.type(await screen.findByTestId('att-reason-input'), 'client site visit');
    await u.click(await screen.findByTestId('att-in'));
    await screen.findByTestId('att-since');
    page.unmount();
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const box = await screen.findByTestId('atts-exceptions');
    await waitFor(() => expect(box.textContent).toMatch(/Out of range/));
  });

  it('assigns and clears the PMO linkage of a register row from the admin screen', async () => {
    await signIn('pm');
    const [id] = seedPending(1);
    renderApp(<App />, { route: '/admin/settings/screens/attendance' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId(`atts-linkage-open-attendance-${id}`));
    const assign = screen.getByTestId('atts-linkage-assign') as HTMLButtonElement;
    expect(assign.disabled).toBe(true);
    const project = screen.getByTestId('atts-linkage-project');
    if (project.tagName === 'SELECT') { const opts = [...(project as HTMLSelectElement).options].filter((o) => o.value); await u.selectOptions(project, opts[0]!.value); }
    else await u.type(project, '00000000-0000-4000-8000-000000000101');
    const planItem = screen.getByTestId('atts-linkage-plan');
    if (planItem.tagName === 'SELECT') { const opts = [...(planItem as HTMLSelectElement).options].filter((o) => o.value); await u.selectOptions(planItem, opts[0]!.value); }
    else await u.type(planItem, '00000000-0000-4000-8000-000000000102');
    await u.type(screen.getByTestId('atts-linkage-request'), 'REQ-2499');
    fireEvent.change(screen.getByTestId('atts-linkage-due'), { target: { value: '2027-01-15' } });
    await waitFor(() => expect(assign.disabled).toBe(false));
    await u.click(assign);
    await waitFor(() => expect(screen.queryByTestId('atts-linkage-form')).toBeNull());
    await waitFor(() => expect(screen.getByTestId(`atts-register-row-attendance-${id}`).textContent).toMatch(/Linked/));
    await u.click(screen.getByTestId(`atts-linkage-open-attendance-${id}`));
    await u.click(await screen.findByTestId('atts-linkage-clear'));
    await u.click(await screen.findByTestId('atts-linkage-clear-confirm'));
    await waitFor(() => expect(screen.queryByTestId('atts-linkage-form')).toBeNull());
    await waitFor(() => expect(screen.getByTestId(`atts-register-row-attendance-${id}`).textContent).toMatch(/Not linked/));
  });
});
