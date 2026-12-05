import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { TaskRegisterSourcesCard } from './StudioSources';

describe('G-C13: Registers feeding this task (workflow editor, read only)', () => {
  it('lists the register rules of a task with a link to Columns, and says so when there are none', async () => {
    await signIn('pm');
    const a = renderApp(<TaskRegisterSourcesCard code="B1" />);
    expect(await screen.findByTestId('studio-source-procurement')).toHaveTextContent(/Procurement/);
    expect(screen.getByTestId('studio-sources-link')).toHaveAttribute('href', '/admin/settings/registers/columns');
    a.unmount();
    renderApp(<TaskRegisterSourcesCard code="NOPE" />);
    expect(await screen.findByTestId('studio-sources-none')).toBeInTheDocument();
  });
});
