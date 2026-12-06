import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { pageContext } from '@/components/ReportProblem';
import { Support } from './Support';

describe('Support tickets (3400)', () => {
  it('shows the off notice while the module is off', async () => {
    await signIn('pm');
    renderApp(<Support />);
    expect(await screen.findByTestId('support-off', {}, { timeout: 8000 })).toBeInTheDocument();
  }, 30_000);
  it('reads the register and record from the address', () => {
    expect(pageContext('/registers/tools_equipment/records/abc', 'http://x/registers/tools_equipment/records/abc')).toMatchObject({ register_key: 'tools_equipment', record_id: 'abc' });
    expect(pageContext('/dashboard', 'http://x/dashboard').register_key).toBeUndefined();
  });
});
