import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const saveMock = vi.fn();
const testMock = vi.fn();
vi.mock('@/api/reportAlertConditions', () => ({
  useSaveAlertConditions: () => ({ mutate: saveMock, isPending: false }),
  useTestAlertConditions: () => ({ mutate: testMock, isPending: false, data: undefined }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { ReportAlertConditionsEditor } from './ReportAlertConditions';
import { leafLabel, treeProblem } from '@/lib/reportAlertConditions';

describe('leafLabel / treeProblem', () => {
  it('labels a relative leaf and rejects too many conditions', () => {
    expect(leafLabel({ kind: 'condition', metric: 'value', op: 'relative_increase', value: 10 })).toBe(
      'value rises by % vs previous run 10',
    );
    const many = {
      kind: 'group' as const, op: 'and' as const,
      children: Array.from({ length: 11 }, () => ({ kind: 'condition' as const, metric: 'value' as const, op: 'gt' as const, value: 1 })),
    };
    expect(treeProblem(many)).toBe('At most 10 conditions.');
    expect(treeProblem({ kind: 'group', op: 'and', children: [{ kind: 'condition', metric: 'value', op: 'gt', value: 1 }] })).toBeNull();
  });
});

describe('ReportAlertConditionsEditor', () => {
  beforeEach(() => { saveMock.mockReset(); testMock.mockReset(); });

  it('adds a condition, then saves with a reason', async () => {
    saveMock.mockImplementation((_b: unknown, opts: { onSuccess: () => void }) => opts.onSuccess());
    render(<ReportAlertConditionsEditor scheduleId="sched-1" reportKey="rep-1" lastValue={100} />);
    fireEvent.click(screen.getByTestId('rac-add'));
    expect(screen.getAllByTestId(/rac-op-/)).toHaveLength(2);
    fireEvent.change(screen.getByTestId('rac-op-1'), { target: { value: 'relative_increase' } });
    fireEvent.change(screen.getByTestId('rac-value-1'), { target: { value: '10' } });
    fireEvent.change(screen.getByTestId('rac-reason'), { target: { value: 'watch the rise' } });
    fireEvent.click(screen.getByTestId('rac-save'));
    await waitFor(() => expect(saveMock).toHaveBeenCalledTimes(1));
    const body = saveMock.mock.calls[0][0] as { report_key: string; conditions: { children: { op: string }[] }; reason: string };
    expect(body.report_key).toBe('rep-1');
    expect(body.conditions.children[1].op).toBe('relative_increase');
    expect(body.reason).toBe('watch the rise');
  });

  it('asks for a value before testing', () => {
    render(<ReportAlertConditionsEditor scheduleId="sched-1" reportKey="rep-1" />);
    fireEvent.click(screen.getByTestId('rac-test'));
    expect(testMock).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('rac-test-value'), { target: { value: '120' } });
    fireEvent.click(screen.getByTestId('rac-test'));
    expect(testMock).toHaveBeenCalledTimes(1);
    expect((testMock.mock.calls[0][0] as { value: number }).value).toBe(120);
  });
});
