import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { StandardTable } from '@/components/StandardTable';

/** FR-12 slice 2 batch 17: the kit takes row handlers (the row is the drop target of a drag); register columns and goals use the shared table. */
describe('Shared table, batch 17', () => {
  it('hands the screen the row handlers: a drag ends on the row it is dropped on', async () => {
    await signIn('pm');
    const drops: string[] = [];
    renderApp(
      <StandardTable screen="t17-dnd" testid="t17" noun="items" exportName="t17" rows={[{ id: 'a' }, { id: 'b' }]} rowId={(r) => r.id}
        rowTestId={(r) => `t17-row-${r.id}`}
        rowHandlers={(r) => ({ onDragOver: (e) => e.preventDefault(), onDrop: () => drops.push(r.id) })}
        cols={[
          { id: 'grip', label: '', w: 60, action: true, text: () => '', cell: (r) => <span draggable data-testid={`t17-grip-${r.id}`} onDragStart={(e) => e.dataTransfer.setData('text/plain', r.id)}>::</span> },
          { id: 'n', label: 'Name', w: 120, text: (r) => r.id, cell: (r) => r.id },
        ]} />,
    );
    const dt = { setData: () => {}, getData: () => 'a', effectAllowed: '' };
    fireEvent.dragStart(await screen.findByTestId('t17-grip-a'), { dataTransfer: dt });
    fireEvent.dragOver(screen.getByTestId('t17-row-b'), { dataTransfer: dt });
    fireEvent.drop(screen.getByTestId('t17-row-b'), { dataTransfer: dt });
    expect(drops).toEqual(['b']);
  });

  it('keeps the toolbar and rows of a settings draft table on the shared table', async () => {
    await signIn('pm');
    renderApp(
      <StandardTable screen="t17-goals" testid="goals" noun="items" exportName="goals" rows={[{ id: 'g1' }]} rowId={(r) => r.id}
        rowTestId={(r) => `goal-row-${r.id}`}
        cols={[{ id: 'n', label: 'Name', w: 240, pinned: true, action: true, text: () => '', cell: (r) => <input data-testid={`goal-name-en-${r.id}`} defaultValue={r.id} aria-label="name" /> }]} />,
    );
    expect(await screen.findByTestId('goals-toolbar')).toBeInTheDocument();
    const u = userEvent.setup();
    await u.type(screen.getByTestId('goal-name-en-g1'), 'x');
    expect(screen.getByTestId('goal-row-g1')).toBeInTheDocument();
  });
});
