import { useState } from 'react';
import { useSaveAlertConditions, useTestAlertConditions } from '@/api/reportAlertConditions';
import { useToast } from '@/components/Toast';
import {
  LEAF_OPS,
  leafLabel,
  treeProblem,
  type ConditionGroup,
  type ConditionLeaf,
  type LeafOp,
} from '@/lib/reportAlertConditions';

/**
 * C1-13 (migration 10320): the advanced alert condition editor for one
 * report schedule. Relative-change leaves compare against the previous run;
 * leaves join with and/or (one group, up to 10 conditions); an optional
 * saved view scopes the alert to that view's result. "Test now" evaluates
 * the tree against the last stored value without saving.
 */
export function emptyGroup(): ConditionGroup {
  return { kind: 'group', op: 'and', children: [{ kind: 'condition', metric: 'value', op: 'gt', value: 100 }] };
}

export function ReportAlertConditionsEditor({ scheduleId, reportKey, initial, lastValue }: {
  scheduleId: string;
  reportKey: string;
  initial?: ConditionGroup | null;
  lastValue?: number | null;
}) {
  const toast = useToast();
  const [group, setGroup] = useState<ConditionGroup>(initial ?? emptyGroup());
  const [savedViewId, setSavedViewId] = useState('');
  const [reason, setReason] = useState('');
  const [testValue, setTestValue] = useState('');
  const save = useSaveAlertConditions(scheduleId);
  const test = useTestAlertConditions();

  const setLeaf = (index: number, patch: Partial<ConditionLeaf>) => {
    const children = group.children.map((c, i) => (i === index && c.kind === 'condition' ? { ...c, ...patch } : c));
    setGroup({ ...group, children });
  };
  const addLeaf = () => {
    if (group.children.length >= 10) return;
    setGroup({ ...group, children: [...group.children, { kind: 'condition', metric: 'value', op: 'gt', value: 100 }] });
  };
  const removeLeaf = (index: number) => {
    if (group.children.length <= 1) return;
    setGroup({ ...group, children: group.children.filter((_, i) => i !== index) });
  };
  const problem = treeProblem(group);

  const onSave = () => {
    if (problem) { toast(problem); return; }
    if (reason.trim().length < 3) { toast('A reason of at least 3 characters is required.'); return; }
    save.mutate(
      { report_key: reportKey, saved_view_id: savedViewId.trim() || null, conditions: group, reason: reason.trim() },
      { onSuccess: () => toast('Alert conditions saved.'), onError: () => toast('Saving the alert conditions failed.') },
    );
  };
  const onTest = () => {
    if (problem) { toast(problem); return; }
    const value = Number(testValue);
    if (!Number.isFinite(value)) { toast('Enter a value to test against.'); return; }
    test.mutate({ conditions: group, value, previous_value: lastValue ?? null });
  };

  return (
    <section aria-label="Advanced alert conditions">
      <h3>Alert conditions</h3>
      <p>
        The alert fires when the report value meets these conditions. Relative conditions compare against the previous
        run; the first run only records the value and never fires.
        {lastValue !== null && lastValue !== undefined ? ` Last value: ${lastValue}.` : ' No value recorded yet.'}
      </p>
      <label>
        Join the conditions with
        <select data-testid="rac-join" value={group.op} onChange={(e) => setGroup({ ...group, op: e.target.value as 'and' | 'or' })}>
          <option value="and">all (and)</option>
          <option value="or">any (or)</option>
        </select>
      </label>
      <ul>
        {group.children.map((child, i) =>
          child.kind === 'condition' ? (
            <li key={i}>
              <span>value</span>
              <select
                data-testid={`rac-op-${i}`}
                value={child.op}
                onChange={(e) => setLeaf(i, { op: e.target.value as LeafOp })}
              >
                {LEAF_OPS.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
              </select>
              <input
                data-testid={`rac-value-${i}`}
                type="number"
                value={child.value}
                onChange={(e) => setLeaf(i, { value: Number(e.target.value) })}
              />
              <span>{leafLabel(child)}</span>
              <button type="button" data-testid={`rac-remove-${i}`} disabled={group.children.length <= 1} onClick={() => removeLeaf(i)}>
                Remove
              </button>
            </li>
          ) : null,
        )}
      </ul>
      <button type="button" data-testid="rac-add" disabled={group.children.length >= 10} onClick={addLeaf}>
        Add condition
      </button>
      <label>
        Alert on a saved view (optional — leave empty for the whole report)
        <input data-testid="rac-saved-view" value={savedViewId} onChange={(e) => setSavedViewId(e.target.value)} placeholder="Saved view id" />
      </label>
      <label>
        Reason
        <input data-testid="rac-reason" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      {problem ? <p role="alert">{problem}</p> : null}
      <button type="button" data-testid="rac-save" disabled={save.isPending || problem !== null} onClick={onSave}>
        Save conditions
      </button>
      <div>
        <label>
          Test value
          <input data-testid="rac-test-value" type="number" value={testValue} onChange={(e) => setTestValue(e.target.value)} />
        </label>
        <button type="button" data-testid="rac-test" disabled={test.isPending || problem !== null} onClick={onTest}>
          Test now
        </button>
        {test.data ? (
          <p data-testid="rac-test-result">
            {test.data.hit ? 'Would fire' : 'Would not fire'}
            {test.data.pct_change !== null ? ` (${test.data.pct_change.toFixed(1)}% vs previous run)` : ' (no previous run)'}
            {test.data.matched.length > 0 ? ` — ${test.data.matched.length} condition(s) met.` : ''}
          </p>
        ) : null}
      </div>
    </section>
  );
}
