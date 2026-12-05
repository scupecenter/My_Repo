import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import { BulkBar } from './TableKit';

describe('BulkBar select all matching rows', () => {
  it('offers the whole filtered set only when every loaded row is picked and more match', async () => {
    const onSelectAll = vi.fn();
    const { rerender } = render(<BulkBar testid="b" count={50} loaded={50} total={120} onClear={() => {}} onSelectAll={onSelectAll} />);
    await userEvent.click(screen.getByTestId('b-select-all'));
    expect(onSelectAll).toHaveBeenCalledTimes(1);
    rerender(<BulkBar testid="b" count={10} loaded={50} total={120} onClear={() => {}} onSelectAll={onSelectAll} />);
    expect(screen.queryByTestId('b-select-all')).toBeNull();
    rerender(<BulkBar testid="b" count={50} loaded={50} total={50} onClear={() => {}} onSelectAll={onSelectAll} />);
    expect(screen.queryByTestId('b-select-all')).toBeNull();
  });
});
