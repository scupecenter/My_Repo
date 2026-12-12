import { AlertTriangle, Clock, Lock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLockCheck, useLockLifecycleSettings, useLockWarnOverride, useSaveLockLifecycleSettings, useScheduleLock, type LifecycleKind } from '@/api/lockLifecycle';
import { FormDialog, errText } from './FormDialog';

/**
 * Contract 0.15.10441 (migration 10441, C4-2): lock lifecycle and modes.
 * A warning is a deterrent, not a block: the editor sees the warning, confirms explicitly,
 * and every override is audited. A delete is always a hard block, never a warning.
 */

/** The warning dialog shown when editing a record whose lock is in warn mode (Google Sheets-style). */
export function LockWarnDialog({ kind, id, testid, onProceed }: { kind: LifecycleKind; id: string; testid: string; onProceed: () => void }) {
  const { t } = useTranslation();
  const check = useLockCheck(kind, id, {});
  const override = useLockWarnOverride(kind, id);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const decision = check.data?.decision;
  if (decision !== 'warn') return null;
  return (
    <>
      <p className="flex items-center gap-2 text-sm text-warn" data-testid={`${testid}-warn`}>
        <AlertTriangle size={14} /> {t('lock_lifecycle.warn_note')}
      </p>
      <button className="btn" data-testid={`${testid}-confirm`} onClick={() => { setErr(null); setOpen(true); }}>{t('lock_lifecycle.warn_confirm')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid={`${testid}-dialog`} busy={override.isPending} error={err} title={t('lock_lifecycle.warn_override_title')}
          onSubmit={(reason) => override.mutate({ reason }, { onSuccess: () => { setOpen(false); onProceed(); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('lock_lifecycle.warn_override_note')}</p>
        </FormDialog>
      )}
    </>
  );
}

/** The scheduled-lock badge: a lock that starts on a date shows its start. */
export function ScheduledLockBadge({ startsAt, endsAt, testid }: { startsAt: string; endsAt: string | null; testid: string }) {
  const { t } = useTranslation();
  return (
    <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-scheduled`}>
      <Clock size={14} /> {t('lock_lifecycle.scheduled', { starts: startsAt })}{endsAt ? ` — ${t('lock_lifecycle.until', { ends: endsAt })}` : ''}
    </span>
  );
}

/** Schedule a lock for one record: start, optional end, mode, and the no-expiry confirmation. */
export function ScheduleLockForm({ kind, id, testid }: { kind: LifecycleKind; id: string; testid: string }) {
  const { t } = useTranslation();
  const schedule = useScheduleLock(kind, id);
  const [starts, setStarts] = useState('');
  const [ends, setEnds] = useState('');
  const [mode, setMode] = useState<'block' | 'warn'>('block');
  const [noExpiry, setNoExpiry] = useState(false);
  const [dlg, setDlg] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('lock_lifecycle.schedule_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('lock_lifecycle.schedule_title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('lock_lifecycle.schedule_note')}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input className="input max-w-56" type="datetime-local" aria-label={t('lock_lifecycle.starts_at')} data-testid={`${testid}-starts`} value={starts} onChange={(e) => setStarts(e.target.value)} />
        <input className="input max-w-56" type="datetime-local" aria-label={t('lock_lifecycle.ends_at')} data-testid={`${testid}-ends`} value={ends} onChange={(e) => setEnds(e.target.value)} />
        <select className="input max-w-40" aria-label={t('lock_lifecycle.mode')} data-testid={`${testid}-mode`} value={mode} onChange={(e) => setMode(e.target.value as 'block' | 'warn')}>
          <option value="block">{t('lock_lifecycle.mode_block')}</option>
          <option value="warn">{t('lock_lifecycle.mode_warn')}</option>
        </select>
        <label className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`${testid}-no-expiry`} checked={noExpiry} onChange={(e) => setNoExpiry(e.target.checked)} />{t('lock_lifecycle.confirm_no_expiry')}</label>
        <button className="btn" data-testid={`${testid}-schedule`} disabled={!starts} onClick={() => { setErr(null); setDlg(true); }}><Lock size={14} /> {t('lock_lifecycle.schedule')}</button>
      </div>
      {done && <p className="mt-2 text-sm text-mute" data-testid={`${testid}-done`}>{done}</p>}
      {dlg && (
        <FormDialog open onClose={() => setDlg(false)} testid={`${testid}-dialog`} busy={schedule.isPending} error={err} title={t('lock_lifecycle.schedule_title')}
          onSubmit={(reason) => schedule.mutate({ reason, starts_at: new Date(starts).toISOString(), ends_at: ends ? new Date(ends).toISOString() : null, mode, confirm_no_expiry: noExpiry }, { onSuccess: (s) => { setDlg(false); setDone(t('lock_lifecycle.scheduled', { starts: s.starts_at })); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('lock_lifecycle.schedule_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** The auto-lock rules manager (kind x state, with the fixed automatic reason), in the record-locks settings page. */
export function AutoLockRules({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const settings = useLockLifecycleSettings();
  const save = useSaveLockLifecycleSettings();
  const [dlg, setDlg] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const rules = settings.data?.auto_lock_on ?? [];
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('lock_lifecycle.auto_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('lock_lifecycle.auto_title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('lock_lifecycle.auto_note')}</p>
      <ul className="space-y-1 text-sm">
        {rules.filter((r) => r.enabled).map((r) => (
          <li key={`${r.kind}-${r.state}`} data-testid={`${testid}-rule-${r.kind}-${r.state}`}>{r.kind} — {r.state}: {r.reason}</li>
        ))}
        {!rules.filter((r) => r.enabled).length && <li className="text-mute">{t('lock_lifecycle.auto_none')}</li>}
      </ul>
      <button className="btn mt-2" data-testid={`${testid}-save`} disabled={!settings.data} onClick={() => { setErr(null); setDlg(true); }}>{t('lock_lifecycle.save')}</button>
      {dlg && settings.data && (
        <FormDialog open onClose={() => setDlg(false)} testid={`${testid}-dialog`} busy={save.isPending} error={err} title={t('lock_lifecycle.save_title')}
          onSubmit={(reason) => save.mutate({ settings: { ...settings.data, auto_lock_on: rules, reason }, version: settings.data.version }, { onSuccess: () => setDlg(false), onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('lock_lifecycle.auto_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
