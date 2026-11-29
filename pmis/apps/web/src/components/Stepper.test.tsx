import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { Stepper, useDraft } from './Stepper';

function Host({ other = false }: { other?: boolean }) {
  const [v, setV] = useState({ kind: other ? 'other' : 'annual', note: '' });
  const d = useDraft('t', 'u1', v, true);
  return (
    <>
      {d.saved && <button type="button" data-testid="resume" onClick={() => setV(d.saved as typeof v)}>resume</button>}
      <Stepper testid="st" submit={<button type="button" data-testid="go" onClick={d.clear}>save</button>} steps={[
        { id: 'a', title: 'A', valid: !!v.kind, content: <input data-testid="kind" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })} /> },
        { id: 'n', title: 'N', show: v.kind === 'other', content: <input data-testid="note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /> },
        { id: 'z', title: 'Z', content: <p>review</p> },
      ]} />
    </>
  );
}

describe('Stepper', () => {
  beforeEach(() => localStorage.clear());
  it('skips a step by a value condition and shows the submit on the last step', () => {
    render(<Host />);
    expect(screen.getByTestId('st-count').textContent).toContain('1');
    fireEvent.click(screen.getByTestId('st-next'));
    expect(screen.getByTestId('st-step-z')).toBeTruthy();
    expect(screen.getByTestId('go')).toBeTruthy();
    expect(screen.queryByTestId('st-next')).toBeNull();
  });
  it('shows the conditional step when the value asks for it', () => {
    render(<Host other />);
    fireEvent.click(screen.getByTestId('st-next'));
    expect(screen.getByTestId('st-step-n')).toBeTruthy();
  });
  it('keeps a draft and offers it again after a reload, and clears it on save', () => {
    const a = render(<Host />);
    fireEvent.change(screen.getByTestId('kind'), { target: { value: 'sick' } });
    a.unmount();
    render(<Host />);
    fireEvent.click(screen.getByTestId('resume'));
    expect((screen.getByTestId('kind') as HTMLInputElement).value).toBe('sick');
    fireEvent.click(screen.getByTestId('st-next'));
    fireEvent.click(screen.getByTestId('go'));
    expect(localStorage.getItem('pmis.draft.t.u1')).toBeNull();
  });
});
