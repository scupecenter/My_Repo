import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ToolHeader, toolLabelLines, useToolFacts } from '@/components/ToolLabel';

/** WH-4: the tool label (calibration or inspection due, owner, region) and the tool record header (site, holder, last movement), both read from the Tools & Equipment record. */
afterEach(() => cleanup());

const rec = { site_code: 'TRP-001', region_id: 1, refs: { users: { u1: { display_name: 'Sara Ali' } } },
  data: { equipment_no: 'TL-0042', name: 'Spectrum analyser', serial_no: 'SN-77', custodian: 'u1', custody_date: '2026-11-20', due_kind: 'Calibration', next_due_date: '2027-02-01' } };

function Probe() {
  const f = useToolFacts(rec, 'en');
  const t = (k: string) => ({ 'toolLabel.serial': 'Serial', 'toolLabel.calibration_due': 'Calibration due', 'toolLabel.inspection_due': 'Inspection due', 'toolLabel.owner': 'Owner' }[k] ?? k);
  return <pre data-testid="probe">{f ? JSON.stringify(toolLabelLines(f, t)) : ''}</pre>;
}

describe('tool label and header', () => {
  it('shows site, holder and the last movement in the header', async () => {
    await signIn('pm');
    renderApp(<ToolHeader record={rec} />);
    expect(await screen.findByTestId('tool-hdr-site')).toHaveTextContent('TRP-001');
    expect(screen.getByTestId('tool-hdr-holder')).toHaveTextContent('Sara Ali');
    expect(screen.getByTestId('tool-hdr-last_move')).toHaveTextContent('2026-11-20');
  });

  it('puts the due date, owner and region on the label', async () => {
    await signIn('pm');
    renderApp(<Probe />);
    const lines = JSON.parse((await screen.findByTestId('probe')).textContent ?? '[]') as string[];
    expect(lines[0]).toBe('Spectrum analyser');
    expect(lines).toContain('Serial: SN-77');
    expect(lines).toContain('Calibration due: 2027-02-01');
    expect(lines).toContain('Owner: Sara Ali');
    expect(lines[4]).toContain('TRP-001');
  });
});
