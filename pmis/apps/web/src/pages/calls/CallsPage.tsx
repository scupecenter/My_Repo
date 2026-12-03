import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { callHref, useAddCall, useCallLogs, type CallLog } from '@/api/voip';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

/** M6 (migration 2210): the Calls page. The call log (own rows; a System Admin sees all), a manual entry and click-to-call. */

const OUTCOMES = ['answered', 'missed', 'voicemail', 'busy', 'failed'] as const;

export function Calls() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useCallLogs();
  const add = useAddCall();
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [number, setNumber] = useState('');
  const [outcome, setOutcome] = useState<CallLog['outcome']>('answered');
  const [duration, setDuration] = useState('');
  const [note, setNote] = useState('');
  if (q.isError && q.error instanceof ApiError && (q.error.status === 403 || q.error.problem.code === 'voip_off')) {
    return <section className="card p-4 text-sm text-mute" data-testid="page-calls-off">{t('voip.off')}</section>;
  }
  if (!q.data) return <QueryFallback queries={[q]} testid="calls-loading" />;
  const rows = q.data;
  return (
    <div className="space-y-4 p-4" data-testid="page-calls">
      <h1 className="text-lg font-bold">{t('voip.title')}</h1>
      <form className="card space-y-2 p-4" data-testid="call-add-form" onSubmit={(e) => {
        e.preventDefault();
        const dur = duration.trim() === '' ? undefined : Number(duration);
        add.mutate(
          { direction, number: number.trim(), outcome, duration_sec: dur, note },
          { onSuccess: () => { setNumber(''); setDuration(''); setNote(''); toast(t('voip.logged')); }, onError: (err) => toast(err.problem.detail ?? err.problem.code) },
        );
      }}>
        <h2 className="font-bold">{t('voip.logCall')}</h2>
        <div className="flex flex-wrap gap-2">
          <select className="input" data-testid="call-direction" value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}>
            <option value="out">{t('voip.direction_out')}</option>
            <option value="in">{t('voip.direction_in')}</option>
          </select>
          <input className="input" data-testid="call-number" aria-label={t('voip.number')} placeholder={t('voip.number')} value={number} onChange={(e) => setNumber(e.target.value)} required />
          <select className="input" data-testid="call-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as CallLog['outcome'])}>
            {OUTCOMES.map((o) => <option key={o} value={o}>{t(`voip.outcome_${o}`)}</option>)}
          </select>
          <input className="input w-28" data-testid="call-duration" inputMode="numeric" aria-label={t('voip.duration')} placeholder={t('voip.duration')} value={duration} onChange={(e) => setDuration(e.target.value)} />
          <input className="input flex-1" data-testid="call-note" aria-label={t('voip.note')} placeholder={t('voip.note')} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn btn-accent" data-testid="call-add-submit" disabled={add.isPending || number.trim().length < 2}>{t('voip.add')}</button>
          {number.trim().length >= 2 && (
            <a className="btn" data-testid="call-dial" href={callHref(number.trim())}>{t('voip.dial')}</a>
          )}
        </div>
      </form>
      <section className="card p-4" data-testid="call-log">
        <h2 className="font-bold">{t('voip.logTitle')}</h2>
        {rows.length === 0 && <p className="text-sm text-mute" data-testid="call-log-empty">{t('voip.empty')}</p>}
        <ul className="divide-y">
          {rows.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-2 py-2 text-sm" data-testid={`call-row-${c.id}`}>
              <span>{t(`voip.direction_${c.direction}`)}</span>
              <a className="font-bold underline" data-testid={`call-dial-${c.id}`} href={callHref(c.number)}>{c.number}</a>
              <span className="text-mute">{t(`voip.outcome_${c.outcome}`)} · {c.duration_sec}s · {new Date(c.at).toLocaleString()}</span>
              {c.site_id !== null && <span className="text-mute">{t('voip.site', { id: c.site_id })}</span>}
              {c.register_key && <span className="text-mute">{c.register_key} / {c.record_id}</span>}
              {c.note !== '' && <span className="w-full text-mute">{c.note}</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
