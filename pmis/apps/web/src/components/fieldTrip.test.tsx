import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { FieldTripSection } from './FieldTripSection';

const mutate = vi.fn();
vi.mock('@/api/fleet', () => ({
  useRequestTrip: () => ({ mutate, isPending: false, isError: false }),
  useTripOpen: () => ({ data: [] }),
  usePmoAssignment: () => ({ data: undefined }),
  usePmoAssignmentChoose: () => ({ mutate: vi.fn(), isPending: false }),
  usePmoAssignmentDraft: () => ({ mutate: vi.fn(), isPending: false }),
  usePmoAssignmentIssue: () => ({ mutate: vi.fn(), isPending: false }),
  usePmoAssignmentClose: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/api/dailyPlan', () => ({
  usePmoRequests: () => ({ data: [] }),
  usePmoCycleOps: () => ({ setNeeds: { mutate: vi.fn(), isPending: false }, transition: { mutate: vi.fn() }, letter: { mutate: vi.fn() } }),
}));
vi.mock('@/api/sites', () => ({
  useSite: () => ({ data: { id: 'site1', site_code: 'TR-001', name: 'Airport Road', name_ar: 'طريق المطار' } }),
}));
vi.mock('./Toast', () => ({ useToast: () => vi.fn() }));
vi.mock('./PeoplePicker', () => ({
  PeoplePicker: ({ value, onChange }: { value: { id: string; display_name: string }[]; onChange: (v: { id: string; display_name: string }[]) => void }) => (
    <button type="button" data-testid="pick-engineer" onClick={() => onChange([...value, { id: 'u1', display_name: 'Eng One' }])}>pick</button>
  ),
}));

afterEach(() => { vi.unstubAllGlobals(); mutate.mockClear(); });

const renderTrip = (ui: Parameters<typeof render>[0]) => render(<MemoryRouter>{ui}</MemoryRouter>);
const ENG = { id: 'u1', display_name: 'Eng One', employee_id: 'E1' };

describe('the field trip section (0.15.803)', () => {
  it('offers the assignment letter with the vehicle and the advance, and sends it', async () => {
    const u = userEvent.setup();
    renderTrip(<FieldTripSection siteId="site1" defaultOpen engineer={ENG} fromDate="2026-12-01" toDate="2026-12-03" reason="installation" />);
    expect(screen.getByTestId('trip-vehicle')).toBeChecked();
    await u.click(screen.getByTestId('trip-letter-check'));
    await u.click(screen.getByTestId('trip-send'));
    expect(mutate).toHaveBeenCalledWith(
      expect.objectContaining({ site_id: 'site1', vehicle: true, advance: false, letter: true, reason: 'installation' }),
      expect.anything(),
    );
  });

  it('prints the letter template with the site, the engineer, the dates and the hand-filled lines', async () => {
    const u = userEvent.setup();
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderTrip(<FieldTripSection siteId="site1" defaultOpen engineer={ENG} fromDate="2026-12-01" toDate="2026-12-03" reason="inspection" />);
    expect(screen.queryByTestId('trip-letter')).not.toBeInTheDocument();
    await u.click(screen.getByTestId('trip-letter-check'));
    const sheet = await screen.findByTestId('trip-letter');
    expect(sheet).toHaveTextContent('Assignment letter');
    expect(screen.getByTestId('trip-letter-site')).toHaveTextContent('TR-001');
    expect(screen.getByTestId('trip-letter-engineers')).toHaveTextContent('Eng One');
    expect(screen.getByTestId('trip-letter-from')).toHaveTextContent('2026-12-01');
    expect(screen.getByTestId('trip-letter-reason')).toHaveTextContent('Inspection visit');
    expect(screen.getByTestId('trip-letter-company')).toBeInTheDocument();
    expect(screen.getByTestId('trip-letter-supervisor')).toBeInTheDocument();
    expect(screen.getByTestId('trip-letter-signature')).toBeInTheDocument();
    await u.click(screen.getByTestId('trip-letter-print'));
    expect(print).toHaveBeenCalled();
    expect(document.body.dataset.printLetter).toBe('1');
  });

  it('the letter alone is a complete request (the booking carries it)', async () => {
    const u = userEvent.setup();
    renderTrip(<FieldTripSection siteId="site1" defaultOpen engineer={ENG} fromDate="2026-12-01" toDate="2026-12-03" reason="other" />);
    await u.click(screen.getByTestId('trip-vehicle'));
    await u.click(screen.getByTestId('trip-letter-check'));
    expect(screen.getByTestId('trip-send')).toBeEnabled();
    await u.click(screen.getByTestId('trip-send'));
    expect(mutate).toHaveBeenCalledWith(expect.objectContaining({ vehicle: false, advance: false, letter: true }), expect.anything());
  });

  it('opens an access-permit or exploratory-visit draft of the Site Requests register, prefilled (1078), and shows the PMO cycle on a plan row (12527)', () => {
    renderTrip(<FieldTripSection siteId="site1" siteCode="TR-001" planDate="2026-12-21" regionId={6} defaultOpen engineer={ENG} fromDate="2026-12-21" toDate="2026-12-21" reason="installation" />);
    expect(screen.getByTestId('trip-open-access')).toHaveAttribute('href', expect.stringContaining('kind=access_permit'));
    expect(screen.getByTestId('trip-open-visit')).toHaveAttribute('href', expect.stringContaining('kind=exploratory_visit'));
    expect(screen.getByTestId('pmo-cycle')).toBeInTheDocument();
    expect(screen.getByTestId('pmo-set-needs')).toBeEnabled();
  });
});
