import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export type StepDef = { id: string; title: string; /** false = the step is skipped (a condition on what was entered, never on who the person is) */ show?: boolean; /** false = Next is off */ valid?: boolean; content: ReactNode };

const key = (form: string, user: string) => `pmis.draft.${form}.${user}`;

/** UX-5: a draft of a form kept on this device, per form and per person. `restore()` hands the saved values back; the draft is removed on `clear()` (after a successful save) or `discard()`. */
export function useDraft<T extends Record<string, unknown>>(form: string, user: string, values: T, on: boolean) {
  const k = key(form, user);
  const [gone, setGone] = useState('');
  // what was kept for this form and person, read when they become known; a write never happens before that read
  const saved = useMemo<T | null>(() => {
    if (!on || gone === k) return null;
    try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v && typeof v === 'object' ? (v as T) : null; } catch { return null; }
  }, [on, k, gone]);
  const armed = useRef('');
  const opened = useRef('');
  const json = JSON.stringify(values);
  useEffect(() => {
    if (!on) return;
    if (armed.current !== k) { armed.current = k; opened.current = json; return; }
    // a form still as it opened (its defaults only) keeps no draft
    try { if (json !== opened.current && Object.values(values).some((x) => (Array.isArray(x) ? x.length : x))) localStorage.setItem(k, json); else localStorage.removeItem(k); } catch { /* private mode */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [json, on, k]);
  const clear = () => { try { localStorage.removeItem(k); } catch { /* private mode */ } setGone(k); };
  return { saved, clear };
}

/**
 * UX-5: a form in steps for small screens. One step at a time, Back and Next, a progress line, steps skipped by a condition on the values, and the last step carries the
 * submit (`submit`). The screen keeps its own values and its own save: this component only lays the form out.
 */
export function Stepper({ steps, submit, testid, goto }: { steps: StepDef[]; submit?: ReactNode; testid: string; /** jump to a step by id (a new `n` jumps again), e.g. to the step that holds a field the server refused */ goto?: { id: string; n: number } }) {
  const { t } = useTranslation();
  const shown = steps.filter((s) => s.show !== false);
  const [at, setAt] = useState(0);
  const i = Math.min(at, shown.length - 1);
  const cur = shown[i];
  const gid = goto?.id, gn = goto?.n;
  const ids = shown.map((x) => x.id).join('|');
  // eslint-disable-next-line react-hooks/set-state-in-effect -- a jump asked by the screen (`goto`, new `n`) is a one-shot external trigger, not derived state
  useEffect(() => { if (!gid) return; const n = ids.split('|').indexOf(gid); if (n >= 0) setAt(n); }, [gid, gn, ids]);
  if (!cur) return null;
  const last = i === shown.length - 1;
  return (
    <div className="space-y-3" data-testid={testid}>
      <ol className="flex gap-1" aria-label={t('stepper.progress')} data-testid={`${testid}-progress`}>
        {shown.map((s, n) => <li key={s.id} aria-current={n === i ? 'step' : undefined} className={`h-1.5 flex-1 rounded ${n <= i ? 'bg-accent' : 'bg-line'}`} />)}
      </ol>
      <p className="text-sm text-mute" data-testid={`${testid}-count`}>{t('stepper.step_of', { n: i + 1, total: shown.length })} · <b className="text-ink">{cur.title}</b></p>
      <div data-testid={`${testid}-step-${cur.id}`}>{cur.content}</div>
      <div className="flex items-center gap-2">
        <button type="button" className="btn min-h-11" disabled={i === 0} data-testid={`${testid}-back`} onClick={() => setAt(i - 1)}>{t('stepper.back')}</button>
        <span className="flex-1" />
        {last ? (submit ?? null) : <button type="button" className="btn btn-accent min-h-11" disabled={cur.valid === false} data-testid={`${testid}-next`} onClick={() => setAt(i + 1)}>{t('stepper.next')}</button>}
      </div>
    </div>
  );
}

export type StepRef = { id: string; title: string };

/**
 * UX-5: the same one-step-at-a-time layout for a long form whose sections are already laid out by the screen (a register record). The screen lists its steps, wraps each section in
 * `flow.show(id)` and renders `<StepTop/>` above and `<StepButtons/>` below; its own Save and Submit stay where they are, so nothing here can block a save.
 */
export function useStepFlow(steps: StepRef[], on: boolean) {
  const [cur, setCur] = useState('');
  const found = steps.findIndex((s) => s.id === cur);
  const idx = found < 0 ? 0 : found;
  return {
    on: on && steps.length > 0, steps, idx, at: steps[idx]?.id ?? '',
    show: (id: string) => !(on && steps.length > 0) || steps[idx]?.id === id,
    goto: (id: string) => { if (steps.some((s) => s.id === id)) setCur(id); },
    back: () => setCur(steps[Math.max(0, idx - 1)]?.id ?? ''),
    next: () => setCur(steps[Math.min(steps.length - 1, idx + 1)]?.id ?? ''),
  };
}
export type StepFlow = ReturnType<typeof useStepFlow>;

export function StepTop({ flow, testid }: { flow: StepFlow; testid: string }) {
  const { t } = useTranslation();
  if (!flow.on) return null;
  return (
    <div className="space-y-2" data-testid={testid}>
      <ol className="flex gap-1" aria-label={t('stepper.progress')} data-testid={`${testid}-progress`}>
        {flow.steps.map((s, n) => <li key={s.id} aria-current={n === flow.idx ? 'step' : undefined} className={`h-1.5 flex-1 rounded ${n <= flow.idx ? 'bg-accent' : 'bg-line'}`} />)}
      </ol>
      <p className="text-sm text-mute" data-testid={`${testid}-count`}>{t('stepper.step_of', { n: flow.idx + 1, total: flow.steps.length })} · <b className="text-ink">{flow.steps[flow.idx]?.title}</b></p>
    </div>
  );
}

export function StepButtons({ flow, testid }: { flow: StepFlow; testid: string }) {
  const { t } = useTranslation();
  if (!flow.on) return null;
  const last = flow.idx === flow.steps.length - 1;
  return (
    <div className="flex items-center gap-2">
      <button type="button" className="btn min-h-11" disabled={flow.idx === 0} data-testid={`${testid}-back`} onClick={flow.back}>{t('stepper.back')}</button>
      <span className="flex-1" />
      {!last && <button type="button" className="btn btn-accent min-h-11" data-testid={`${testid}-next`} onClick={flow.next}>{t('stepper.next')}</button>}
    </div>
  );
}
