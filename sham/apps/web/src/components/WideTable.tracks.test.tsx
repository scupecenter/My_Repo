import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { WideTable, type WideColumn, type WideTableRow } from './WideTable';
import { renderApp } from '@/test/utils';

const cols: WideColumn[] = [
  { key: 'alpha', header: 'Alpha' },
  { key: 'beta', header: 'Beta', minWidth: 200 },
];
const rows: WideTableRow[] = [
  { id: 'r1', code: 'S-001' },
  { id: 'r2', code: 'S-002' },
];

function renderWide() {
  return renderApp(
    <WideTable
      testid="wt"
      tableTestid="wt-table"
      scrollTestid="wt-scroll"
      label="wide"
      idHeader="Site ID"
      columns={cols}
      rows={rows}
      cell={() => ({ text: 'x' })}
      onSave={async () => {}}
      picked={new Set<string>()}
      onPick={() => {}}
      onPickAll={() => {}}
      height={300}
      hasMore={false}
      loadingMore={false}
      onMore={() => {}}
      moreTestid="wt-more"
      loaded
      filtered={false}
      onClear={() => {}}
      emptyTestid="wt-empty"
      emptyTitle="none"
    />,
  );
}

describe('wide table on TableKit tracks (N-019)', () => {
  it('lays the header and every row on one track template: pinned # (80px) and Site ID (110px), then one track per column', () => {
    renderWide();
    const table = screen.getByTestId('wt-table');
    expect(table).toHaveAttribute('role', 'table');
    expect(table).toHaveAttribute('aria-colcount', '4');
    const num = screen.getByTestId('wide-col-num');
    const site = screen.getByTestId('wide-col-site');
    expect(num.style.position).toBe('sticky');
    expect(num.style.insetInlineStart).toBe('0px');
    expect(site.style.position).toBe('sticky');
    expect(site.style.insetInlineStart).toBe('80px');
    // the header rowgroup owns the template; the # cell sits in a display:contents row inside it
    const template = (num.parentElement!.parentElement as HTMLElement).style.gridTemplateColumns;
    expect(template).toBe('80px 110px 150px 200px');
    expect(screen.getByTestId('wide-row-S-001').style.gridTemplateColumns).toBe(template);
    expect(screen.getByTestId('wide-row-S-002').style.gridTemplateColumns).toBe(template);
  });

  it('pins the two identity cells of every body row at the same offsets as the header', () => {
    renderWide();
    const row = screen.getByTestId('wide-row-S-001');
    const cells = row.querySelectorAll('[role="cell"]');
    expect((cells[0] as HTMLElement).style.position).toBe('sticky');
    expect((cells[0] as HTMLElement).style.insetInlineStart).toBe('0px');
    expect((cells[1] as HTMLElement).style.position).toBe('sticky');
    expect((cells[1] as HTMLElement).style.insetInlineStart).toBe('80px');
  });

  it('places each column name on its own grid line, one per track after the pinned pair', () => {
    renderWide();
    expect(screen.getByTestId('wide-col-alpha').style.gridColumn).toBe('3 / span 1');
    expect(screen.getByTestId('wide-col-beta').style.gridColumn).toBe('4 / span 1');
  });
});
