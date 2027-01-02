import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { BulkLinkDialog, commonSiteId } from './BulkLinkDialog';

vi.mock('./P4cPanels', () => ({ RecordLinkSelect: ({ field, onChange }: { field: string; onChange: (v: string | null) => void }) => <button type="button" data-testid={`pick-${field}`} onClick={() => onChange('rec-1')}>pick</button> }));

describe('commonSiteId', () => {
  it('is the shared site, or null when the sites differ or are missing', () => {
    expect(commonSiteId([{ site_id: 'a' }, { site_id: 'a' }])).toBe('a');
    expect(commonSiteId([{ site_id: 'a' }, { site_id: 'b' }])).toBeNull();
    expect(commonSiteId([{ site_id: null }])).toBeNull();
  });
});

describe('BulkLinkDialog (L-A5)', () => {
  it('applies the chosen link field and record to the selection', () => {
    const onApply = vi.fn();
    const links = [{ field: 'po_ref', target_register: 'procurement', same_site: true, enforce: false }];
    render(<BulkLinkDialog open registerKey="gecol" count={3} siteId="s1" links={links} fields={[]} onClose={() => undefined} onApply={onApply} />);
    expect(screen.getByTestId('bulk-link-apply')).toBeDisabled();
    fireEvent.change(screen.getByTestId('bulk-link-field'), { target: { value: 'po_ref' } });
    fireEvent.click(screen.getByTestId('pick-po_ref'));
    fireEvent.click(screen.getByTestId('bulk-link-apply'));
    expect(onApply).toHaveBeenCalledWith('po_ref', 'rec-1');
  });
  it('warns when a one-site link is used on records of different sites', () => {
    const links = [{ field: 'po_ref', target_register: 'procurement', same_site: true, enforce: false }];
    render(<BulkLinkDialog open registerKey="gecol" count={2} siteId={null} links={links} fields={[]} onClose={() => undefined} onApply={() => undefined} />);
    fireEvent.change(screen.getByTestId('bulk-link-field'), { target: { value: 'po_ref' } });
    expect(screen.getByTestId('bulk-link-sites')).toBeInTheDocument();
  });
});
