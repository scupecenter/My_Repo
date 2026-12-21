import { describe, expect, it, vi } from 'vitest';
import { createRecorder } from './controlChanges';

describe('control changes recorder', () => {
  it('notes the old value at once but tells the owner only after the event, so a controlled field keeps its typed text', async () => {
    const root = document.createElement('div');
    root.innerHTML = '<textarea aria-label="Reason"></textarea><div data-sui-skip=""><textarea aria-label="Bar reason"></textarea></div>';
    document.body.append(root);
    const onChange = vi.fn();
    const rec = createRecorder(root, ['On', 'Off'], onChange);
    const [field, barField] = [...root.querySelectorAll('textarea')];
    field.dispatchEvent(new Event('focusin', { bubbles: true }));
    field.value = 'field teams';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // no synchronous re-render during capture: the page handler still reads the typed value first
    expect(onChange).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(rec.list()).toEqual([{ id: 'c0', label: 'Reason', from: '-', to: 'field teams' }]);
    // the save bar's own reason is not a setting change and never notifies
    barField.dispatchEvent(new Event('focusin', { bubbles: true }));
    barField.value = 'because';
    barField.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(rec.list()).toHaveLength(1);
    rec.stop();
    root.remove();
  });
});
