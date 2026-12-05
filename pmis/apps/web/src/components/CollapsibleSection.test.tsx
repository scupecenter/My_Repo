import { render, screen } from '@testing-library/react';
import { CollapsibleSection } from '@/components/CollapsibleSection';
import { saveNavGadgets } from '@/lib/navGadgets';
import '@/test/setup';

describe('CollapsibleSection (N-068)', () => {
  it('renders an open details wrapper with its title by default', () => {
    render(<CollapsibleSection title="Summary" testid="site-sec-summary"><p>body</p></CollapsibleSection>);
    const el = screen.getByTestId('site-sec-summary');
    expect(el.tagName).toBe('DETAILS');
    expect((el as HTMLDetailsElement).open).toBe(true);
    expect(screen.getByTestId('site-sec-summary-toggle').textContent).toContain('Summary');
    expect(screen.getByText('body')).toBeTruthy();
  });
  it('falls back to a plain always-open wrapper when the site-sections switch is off', () => {
    saveNavGadgets({ site_sections: false });
    render(<CollapsibleSection title="Summary" testid="site-sec-summary"><p>body</p></CollapsibleSection>);
    expect(screen.getByTestId('site-sec-summary').tagName).toBe('DIV');
    expect(screen.queryByTestId('site-sec-summary-toggle')).toBeNull();
    expect(screen.getByText('body')).toBeTruthy();
  });
});
