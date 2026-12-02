import * as Dialog from '@radix-ui/react-dialog';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { DateInput } from '@/components/DateInput';
import { useAskLeave, useUnsavedGuard, type GuardSource } from '@/lib/unsavedGuard';
import { toValue, type BulkInput, type BulkValue } from '@/lib/siteBulkEdit';

/**
 * The one bulk-edit flow (decision 4): pick a field, enter one value (or clear it), see how many records change and how many are skipped and why, confirm,
 * watch the progress, read the result (saved, skipped, failed with the reason). Sites, registers and the warehouse items use it with their own adapter: the
 * adapter says which fields can be edited, plans the change, and saves one record by the same path as a single edit, so rights, locks and rules stay with the server.
 */
export type BulkFlowField = { id: string; label: string; kind: BulkInput; options?: { value: string; label: string }[]; /** a typed editor of the screen (a register field); it gives the value itself */ input?: (value: unknown, onChange: (v: unknown) => void) => ReactNode; note?: ReactNode };
export type BulkFlowPlan = { change: string[]; skipped: { id: string; reason: string }[] };
export type BulkFlowOutcome = { id: string; error?: string };

export type BulkFlowProps = {
  testid?: string;
  title: string;
  rights: string;
  noFields: string;
  /** "{{change}} will change, {{skipped}} skipped." */
  preview: (change: number, skipped: number) => string;
  clearNote: string;
  fields: BulkFlowField[];
  plan: (field: BulkFlowField, value: BulkValue | unknown | null) => BulkFlowPlan;
  skipReasons: string[];
  skipLabel: (reason: string, count: number) => string;
  /** save the listed records; a failure of one never stops the others */
  run: (field: BulkFlowField, value: unknown, ids: string[], onProgress: (done: number) => void) => Promise<BulkFlowOutcome[]>;
  onRefresh?: () => Promise<unknown>;
  onClose: (failed?: string[]) => void;
};

type Phase = 'form' | 'running' | 'done';

export function BulkEditFlow({ testid = 'bulk-edit', title, rights, noFields, preview, clearNote, fields, plan: planFor, skipReasons, skipLabel, run, onRefresh, onClose }: BulkFlowProps) {
  const { t } = useTranslation();
  const [fid, setFid] = useState('');
  const [draft, setDraft] = useState<unknown>('');
  const [clear, setClear] = useState(false);
  const [phase, setPhase] = useState<Phase>('form');
  const [done, setDone] = useState(0);
  const [outcomes, setOutcomes] = useState<BulkFlowOutcome[]>([]);
  const [snap, setSnap] = useState<BulkFlowPlan | null>(null);
  const field = fields.find((f) => f.id === fid);
  const value: unknown = !field ? null : field.input ? (draft === '' || draft === undefined ? null : draft) : toValue(field.kind, String(draft ?? ''));
  const plan = field && clear ? planFor(field, null) : field && value !== null ? planFor(field, value) : null;
  const shown = phase === 'form' ? plan : snap;
  const skipCount = (r: string) => shown?.skipped.filter((s) => s.reason === r).length ?? 0;
  const failed = outcomes.filter((o) => o.error !== undefined);
  // Decision 11: a value picked or typed in the flow (or the clear choice) is guarded, as FormDialog input is; closing the dialog by Cancel, Esc or a click outside asks first
  const src: GuardSource = { scope: 'dialogs', dirty: () => phase === 'form' && (clear || (draft !== '' && draft !== undefined)), label: title };
  useUnsavedGuard(src);
  const ask = useAskLeave(src);

  const confirm = async () => {
    if (!field || !plan || !plan.change.length) return;
    setSnap(plan); setPhase('running'); setDone(0);
    const res = await run(field, clear ? null : value, plan.change, setDone);
    if (onRefresh) await onRefresh();
    setOutcomes(res); setPhase('done');
  };
  const skipList = (
    <ul className="list-disc ps-5 text-xs text-mute">
      {skipReasons.filter((r) => skipCount(r) > 0).map((r) => <li key={r} data-testid={`${testid}-skip-${r}`}>{skipLabel(r, skipCount(r))}</li>)}
    </ul>
  );
  const editor = !field ? null : field.input ? <div data-testid={`${testid}-value`}>{field.input(draft, setDraft)}</div> : field.kind === 'list' || field.kind === 'boolean' ? (
    <select id={`${testid}-value`} data-testid={`${testid}-value`} data-input={field.kind} className="input w-full" value={String(draft ?? '')} onChange={(e) => setDraft(e.target.value)}>
      <option value="">{t('sites.wide_bulk_choose')}</option>
      {field.kind === 'boolean' ? <><option value="true">{t('common.yes')}</option><option value="false">{t('common.no')}</option></> : (field.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  ) : field.kind === 'date'
    ? <DateInput id={`${testid}-value`} data-testid={`${testid}-value`} data-input={field.kind} className="input w-full" value={String(draft ?? '')} onChange={(e) => setDraft(e.target.value)} />
    : <input id={`${testid}-value`} data-testid={`${testid}-value`} data-input={field.kind} type={field.kind} step={field.kind === 'number' ? 'any' : undefined} className="input w-full" value={String(draft ?? '')} onChange={(e) => setDraft(e.target.value)} />;

  return (
    <Dialog.Root open onOpenChange={(o) => { if (!o && phase !== 'running') ask(() => onClose(phase === 'done' ? failed.map((f) => f.id) : undefined)); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content data-testid={testid} className="card fixed inset-x-0 top-[6vh] z-[70] mx-auto max-h-[88vh] w-[min(560px,94vw)] space-y-3 overflow-y-auto p-5">
          <Dialog.Title className="text-lg font-bold">{title}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute">{rights}</Dialog.Description>
          {phase === 'form' && (
            <>
              {!fields.length ? <p data-testid={`${testid}-none`} className="text-sm">{noFields}</p> : (
                <>
                  <label className="block text-sm font-semibold" htmlFor={`${testid}-field`}>{t('sites.wide_bulk_field')}</label>
                  <select id={`${testid}-field`} data-testid={`${testid}-field`} className="input w-full" value={fid} onChange={(e) => { setFid(e.target.value); setDraft(''); setClear(false); }}>
                    <option value="">{t('sites.wide_bulk_choose')}</option>
                    {fields.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                  </select>
                  {field && (
                    <div>
                      <label className="flex items-center gap-2 text-sm" htmlFor={`${testid}-clear`}>
                        <input id={`${testid}-clear`} data-testid={`${testid}-clear`} type="checkbox" checked={clear} onChange={(e) => setClear(e.target.checked)} />
                        {t('sites.wide_bulk_clear')}
                      </label>
                      {clear ? <p className="mt-1 text-xs text-mute" data-testid={`${testid}-clear-hint`}>{clearNote}</p> : <>
                        <label className="block text-sm font-semibold" htmlFor={`${testid}-value`}>{t('sites.wide_bulk_value')}</label>
                        {editor}
                        {field.note}
                      </>}
                    </div>
                  )}
                  {plan && (
                    <div data-testid={`${testid}-preview`} aria-live="polite" className="rounded border border-line p-2 text-sm">
                      <b>{preview(plan.change.length, plan.skipped.length)}</b>
                      {skipList}
                    </div>
                  )}
                </>
              )}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn" data-testid={`${testid}-cancel`} onClick={() => ask(() => onClose())}>{t('common.cancel')}</button>
                <button type="button" className="btn btn-accent" data-testid={`${testid}-confirm`} disabled={!plan || !plan.change.length} onClick={() => void confirm()}>{t('sites.wide_bulk_confirm')}</button>
              </div>
            </>
          )}
          {phase === 'running' && <p role="status" data-testid={`${testid}-progress`}>{t('sites.wide_bulk_saving', { done, total: snap?.change.length ?? 0 })}</p>}
          {phase === 'done' && (
            <>
              <div data-testid={`${testid}-result`} aria-label={t('sites.wide_bulk_result')} className="space-y-1 text-sm">
                <p>{field?.label}</p>
                <p data-testid={`${testid}-saved`}>{t('sites.wide_bulk_saved', { count: outcomes.length - failed.length })}</p>
                <p data-testid={`${testid}-skipped`}>{t('sites.wide_bulk_skipped', { count: snap?.skipped.length ?? 0 })}</p>
                {skipList}
                <p data-testid={`${testid}-failed`}>{t('sites.wide_bulk_failed', { count: failed.length })}</p>
                {failed.length > 0 && (
                  <ul className="list-disc ps-5 text-xs text-lateInk" data-testid={`${testid}-failures`}>
                    {failed.map((f) => <li key={f.id}><b className="mono">{f.id}</b>: {f.error}</li>)}
                  </ul>
                )}
              </div>
              <div className="flex justify-end"><button type="button" className="btn btn-accent" data-testid={`${testid}-close`} onClick={() => onClose(failed.map((f) => f.id))}>{t('common.close')}</button></div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
