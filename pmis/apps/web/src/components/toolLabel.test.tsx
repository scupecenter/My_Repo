import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ToolHeader } from '@/components/ToolLabel';

/** WH-4: the tool record header (site, holder, last movement), read from the Tools & Equipment record. */
afterEach(() => cleanup());

const rec = { site_code: 'TRP-001', region_id: 1, refs: { users: { u1: { display_name: 'Sara Ali' } } }, data: { custodian: 'u1', custody_date: '2026-11-20' } };

describe('tool header', () => {
  it('shows site, holder and the last movement', async () => {
    await signIn('pm');
    renderApp(<ToolHeader record={rec} />);
    expect(await screen.findByTestId('tool-hdr-site')).toHaveTextContent('TRP-001');
    expect(screen.getByTestId('tool-hdr-holder')).toHaveTextContent('Sara Ali');
    expect(screen.getByTestId('tool-hdr-last_move')).toHaveTextContent('2026-11-20');
  });
});
