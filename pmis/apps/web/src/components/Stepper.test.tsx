import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import '@/i18n';
import userEvent from '@testing-library/user-event';
import { StepButtons, Stepper, StepTop, useDraft, useStepFlow } from './Stepper';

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

describe('UX-5 step flow for a long form laid out by the screen', () => {
  it('shows one section, moves with Back and Next, and jumps to a named step', async () => {
    const u = userEvent.setup();
    function Demo() {
      const flow = useStepFlow([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }, { id: 'c', title: 'C' }], true);
      return <div><StepTop flow={flow} testid="f" />{flow.show('a') && <p>sec-a</p>}{flow.show('b') && <p>sec-b</p>}{flow.show('c') && <p>sec-c</p>}<StepButtons flow={flow} testid="f" /><button onClick={() => flow.goto('c')}>jump</button></div>;
    }
    render(<Demo />);
    expect(screen.getByText('sec-a')).toBeInTheDocument();
    expect(screen.queryByText('sec-b')).toBeNull();
    await u.click(screen.getByTestId('f-next'));
    expect(screen.getByText('sec-b')).toBeInTheDocument();
    await u.click(screen.getByText('jump'));
    expect(screen.getByText('sec-c')).toBeInTheDocument();
    expect(screen.queryByTestId('f-next')).toBeNull();
    await u.click(screen.getByTestId('f-back'));
    expect(screen.getByText('sec-b')).toBeInTheDocument();
  });
  it('off: every section shows and no controls', () => {
    function Demo() {
      const flow = useStepFlow([{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], false);
      return <div><StepTop flow={flow} testid="f" />{flow.show('a') && <p>sec-a</p>}{flow.show('b') && <p>sec-b</p>}<StepButtons flow={flow} testid="f" /></div>;
    }
    render(<Demo />);
    expect(screen.getByText('sec-a')).toBeInTheDocument();
    expect(screen.getByText('sec-b')).toBeInTheDocument();
    expect(screen.queryByTestId('f-next')).toBeNull();
  });
});
