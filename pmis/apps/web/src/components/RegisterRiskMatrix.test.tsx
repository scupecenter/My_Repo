import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RegisterDefinition, RegisterRecord } from '@/api/registers';
import { layoutsOf } from './RegisterViews';
import { RegisterRiskMatrix, hasRiskMatrix } from './RegisterRiskMatrix';
import { riskBandOf } from '@/lib/riskBands';

const F = (code: string, type: string, extra: Record<string, unknown> = {}) => ({ code, type, label_en: code, label_ar: code, in_list: true, ...extra });
const def = { register_key: 'risks', name_en: 'Risk Register', name_ar: 'سجل المخاطر', site_scoped: false, fields: [F('risk_id', 'text'), F('probability', 'number'), F('impact', 'number')] } as unknown as RegisterDefinition;
const rec = (id: string, data: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ id, state: 'entry', data, version: 1, allowed_actions: ['edit'], ...extra }) as unknown as RegisterRecord;
const dt = () => { const m = new Map<string, string>(); return { setData: (k: string, v: string) => m.set(k, v), getData: (k: string) => m.get(k) ?? '', effectAllowed: '' }; };

describe('N-077 risk matrix', () => {
  it('is offered only where the register has a probability and an impact', () => {
    expect(hasRiskMatrix(def)).toBe(true);
    expect(layoutsOf(def)).toContain('matrix');
    const other = { ...def, fields: [F('status', 'list')] } as unknown as RegisterDefinition;
    expect(layoutsOf(other)).not.toContain('matrix');
  });

  it('bands follow the dashboard bands and reject a rating outside 1 to 5', () => {
    expect([riskBandOf(2, 2), riskBandOf(3, 3), riskBandOf(4, 4), riskBandOf(5, 5), riskBandOf(6, 1), riskBandOf(undefined, 2)]).toEqual(['low', 'medium', 'high', 'critical', null, null]);
  });

  it('puts each risk in its cell, lists unrated ones, and re-rates by drop or Alt + arrow', () => {
    const onMove = vi.fn();
    const onRefused = vi.fn();
    const rows = [rec('a', { risk_id: 'R1', probability: 2, impact: 3 }), rec('b', { risk_id: 'R2' }), rec('c', { risk_id: 'R3', probability: 5, impact: 5 }, { allowed_actions: [] })];
    render(<RegisterRiskMatrix def={def} records={rows} onOpen={() => undefined} onMove={onMove} onRefused={onRefused} partial={null} admin={false} />);
    expect(screen.getByTestId('risk-cell-2-3')).toHaveAttribute('data-count', '1');
    expect(screen.getByTestId('risk-cell-5-5')).toHaveAttribute('data-band', 'critical');
    expect(screen.getByTestId('risk-matrix-unrated')).toBeInTheDocument();
    // drop a rated risk on another cell
    let data = dt();
    fireEvent.dragStart(screen.getByTestId('risk-chip-a'), { dataTransfer: data });
    fireEvent.drop(screen.getByTestId('risk-cell-4-4'), { dataTransfer: data });
    expect(onMove).toHaveBeenCalledWith(rows[0], 4, 4);
    // an unrated risk dropped on a cell is rated
    data = dt();
    fireEvent.dragStart(screen.getByTestId('risk-chip-b'), { dataTransfer: data });
    fireEvent.drop(screen.getByTestId('risk-cell-1-1'), { dataTransfer: data });
    expect(onMove).toHaveBeenCalledWith(rows[1], 1, 1);
    // a risk the caller may not edit is refused with a reason and not moved
    data = dt();
    fireEvent.dragStart(screen.getByTestId('risk-chip-c'), { dataTransfer: data });
    fireEvent.drop(screen.getByTestId('risk-cell-1-5'), { dataTransfer: data });
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(2);
    // Alt + ArrowUp raises the probability by one
    fireEvent.keyDown(screen.getByTestId('risk-chip-a'), { key: 'ArrowUp', altKey: true });
    expect(onMove).toHaveBeenLastCalledWith(rows[0], 3, 3);
  });

  it('shows no drag note of an editor when the caller cannot move cards', () => {
    render(<RegisterRiskMatrix def={def} records={[rec('a', { probability: 1, impact: 1 })]} onOpen={() => undefined} partial={null} admin={false} />);
    expect(screen.getByTestId('risk-chip-a')).not.toHaveAttribute('draggable');
  });
});
