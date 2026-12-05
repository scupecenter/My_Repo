import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderApp } from '@/test/utils';
import { dragTo } from '@/test/dnd';
import { SortItem, SortRoot } from './Dnd';

const list = (onMove: (a: string, b: string) => void, horizontal = false) => (
  <SortRoot ids={['a', 'b', 'c']} onMove={onMove} horizontal={horizontal}>
    <SortItem id="a" label="A" data-testid="s-a">A</SortItem>
    <SortItem id="b" label="B" data-testid="s-b">B</SortItem>
    <SortItem id="c" label="C" disabled data-testid="s-c">C</SortItem>
  </SortRoot>
);

describe('R3-13 sortable mode', () => {
  it('reports from and to when an item is dropped on another, with the insertion line while over', async () => {
    const onMove = vi.fn();
    renderApp(list(onMove));
    const release = await dragTo(screen.getByTestId('s-a'), screen.getByTestId('s-b'), { drop: false });
    await waitFor(() => expect(screen.getByTestId('s-b')).toHaveAttribute('data-insert', 'after'));
    await release();
    expect(onMove).toHaveBeenCalledWith('a', 'b');
  });

  it('a disabled item is neither picked up nor a place to drop', async () => {
    const onMove = vi.fn();
    renderApp(list(onMove));
    await dragTo(screen.getByTestId('s-c'), screen.getByTestId('s-b'));
    await dragTo(screen.getByTestId('s-a'), screen.getByTestId('s-c'));
    expect(onMove).not.toHaveBeenCalled();
  });

  it('Alt + arrow moves one place at once, and stops at the ends', () => {
    const onMove = vi.fn();
    renderApp(list(onMove));
    fireEvent.keyDown(screen.getByTestId('s-a'), { key: 'ArrowDown', altKey: true });
    expect(onMove).toHaveBeenCalledWith('a', 'b');
    fireEvent.keyDown(screen.getByTestId('s-a'), { key: 'ArrowUp', altKey: true });
    expect(onMove).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(screen.getByTestId('s-b'), { key: 'ArrowDown' });
    expect(onMove).toHaveBeenCalledTimes(1);
  });

  it('a horizontal list follows the reading direction', () => {
    const onMove = vi.fn();
    renderApp(list(onMove, true));
    fireEvent.keyDown(screen.getByTestId('s-b'), { key: 'ArrowLeft', altKey: true });
    expect(onMove).toHaveBeenCalledWith('b', 'a');
    document.documentElement.dir = 'rtl';
    fireEvent.keyDown(screen.getByTestId('s-a'), { key: 'ArrowLeft', altKey: true });
    document.documentElement.dir = '';
    expect(onMove).toHaveBeenLastCalledWith('a', 'b');
  });
});
