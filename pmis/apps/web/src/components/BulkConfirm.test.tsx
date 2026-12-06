import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useBulkConfirm } from '@/components/BulkConfirm';
import { renderApp, signIn } from '@/test/utils';

function Host({ n, run }: { n: number; run: () => void }) {
  const c = useBulkConfirm();
  return <><button type="button" onClick={() => c.guard(n, run, 'Done')}>go</button>{c.dialog}</>;
}

describe('bulk confirm (UX-2)', () => {
  it('runs at once up to the threshold and asks first above it', async () => {
    await signIn('pm');
    const u = userEvent.setup(); const small = vi.fn(); const big = vi.fn();
    const a = renderApp(<Host n={20} run={small} />, { locale: 'en' });
    await u.click(screen.getByText('go'));
    expect(small).toHaveBeenCalledTimes(1);
    a.unmount();
    renderApp(<Host n={21} run={big} />, { locale: 'en' });
    await u.click(screen.getByText('go'));
    expect(big).not.toHaveBeenCalled();
    expect(await screen.findByTestId('bulk-confirm-text')).toBeTruthy();
  });
});
