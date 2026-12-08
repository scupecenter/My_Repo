import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { renderApp } from '@/test/utils';
import { dragTo } from '@/test/dnd';
import { DndRoot, DragItem, DropZone } from './Dnd';

describe('MO-4 unified drag and drop', () => {
  it('shows a ghost and a placeholder while dragging and reports the drop', async () => {
    const onDrop = vi.fn();
    renderApp(
      <DndRoot onDrop={onDrop}>
        <DragItem as="li" id="a" label="Card A" data-testid="item-a">Card A</DragItem>
        <DropZone id="z" label="Zone Z" data-testid="zone-z">Zone</DropZone>
      </DndRoot>,
    );
    const release = await dragTo(screen.getByTestId('item-a'), screen.getByTestId('zone-z'), { drop: false });
    expect(await screen.findByTestId('dnd-ghost')).toHaveTextContent('Card A');
    expect(screen.getByTestId('item-a')).toHaveAttribute('data-dragging', 'true');
    await waitFor(() => expect(screen.getByTestId('zone-z')).toHaveAttribute('data-over', 'true'));
    await release();
    expect(onDrop).toHaveBeenCalledWith('a', 'z');
    await waitFor(() => expect(screen.queryByTestId('dnd-ghost')).toBeNull());
  });

  it('a disabled item cannot be picked up', async () => {
    const onDrop = vi.fn();
    renderApp(
      <DndRoot onDrop={onDrop}>
        <DragItem id="a" disabled data-testid="item-a">Card A</DragItem>
        <DropZone id="z" data-testid="zone-z">Zone</DropZone>
      </DndRoot>,
    );
    await dragTo(screen.getByTestId('item-a'), screen.getByTestId('zone-z'));
    expect(onDrop).not.toHaveBeenCalled();
  });
});
