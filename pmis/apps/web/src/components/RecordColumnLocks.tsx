import { Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useColumnLockSettings, useEntityLocks, useLockState, useSaveColumnLockSettings, useSetEntityColumnLock, type RecordColumnKind } from '@/api/entityLocks';
import { FormDialog, errText } from './FormDialog';

/**
 * Contract 0.15.10440 (migration 10440, C4-1): column locks of the five record kinds
 * (site, company, task, snag, document). A locked column is read-only for everyone except a
 * System Admin; the database refuses a write that changes the stored value (re-sending the
 * same value is accepted, as in 0103). Column locks of a kind are off until enabled for
 * that kind in the record-locks settings.
 */

/** The badge on a locked field of a record page: which column is locked, by whom, and why. */
export function RecordColumnLockBadge({ kind, id, field, testid }: { kind: RecordColumnKind; id: string; field: string; testid: string }) {
  const { t } = useTranslation();
  const state = useLockState(kind, id);
  const locked = (state.data?.columns ?? []).find((c) => c.field === field);
  if (!locked) return null;
  return (
    <span className="chip ms-2 bg-lockBg text-lockInk" data-testid={`${testid}-badge`} title={`${locked.reason} — ${locked.locked_by ?? ''}`}>
      <Lock size={14} /> {t('column_locks.locked_field', { field })} — {locked.reason}
    </span>
  );
}

/** The column locks of one record kind, with Unlock and a picker to lock one more column. Every column listed is shared by all regions. */
export function RecordColumnLocks({ kind, options, testid }: { kind: RecordColumnKind; options: { code: string; label: string }[]; testid: string }) {
  const { t } = useTranslation();
  const locks = useEntityLocks(kind);
  const settings = useColumnLockSettings();
  const set = useSetEntityColumnLock(kind);
  const [pick, setPick] = useState('');
  const [dlg, setDlg] = useState<{ field: string; locked: boolean } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const enabled = (settings.data?.enabled_by_kind ?? {})[kind] === true;
  const open = (locks.data?.columns ?? []).filter((c) => c.kind === kind);
  const label = (code: string) => options.find((o) => o.code === code)?.label ?? code;
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('column_locks.title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('column_locks.title')}</h3>
      {!enabled && <p className="mb-2 text-sm text-mute">{t('column_locks.not_enabled')}</p>}
      {enabled && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <select className="input max-w-64" aria-label={t('column_locks.column_select')} data-testid={`${testid}-select`} value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">{t('column_locks.column_select')}</option>
              {options.filter((o) => !open.some((c) => c.field === o.code)).map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
            </select>
            <button className="btn" data-testid={`${testid}-lock`} disabled={!pick} onClick={() => { setErr(null); setDlg({ field: pick, locked: true }); }}><Lock size={14} /> {t('column_locks.lock_column')}</button>
          </div>
          <ul className="mt-2 space-y-1 text-sm">
            {open.map((c) => (
              <li key={c.id} data-testid={`${testid}-open-${c.field}`} className="flex items-center gap-2">
                <span className="chip bg-lockBg text-lockInk">{label(c.field)}</span><span className="text-mute">{c.reason}</span>
                <button className="btn ms-auto" onClick={() => { setErr(null); setDlg({ field: c.field, locked: false }); }}><Unlock size={14} /> {t('column_locks.unlock_column')}</button>
              </li>
            ))}
            {!open.length && <li className="text-mute">{t('entity_locks.none')}</li>}
          </ul>
          <p className="mt-2 text-sm text-mute">{t('column_locks.shared_note')}</p>
        </>
      )}
      {dlg && (
        <FormDialog open onClose={() => setDlg(null)} testid={`${testid}-dialog`} busy={set.isPending} error={err} title={t(dlg.locked ? 'column_locks.lock_column' : 'column_locks.unlock_column')}
          onSubmit={(reason) => set.mutate({ field: dlg.field, locked: dlg.locked, reason }, { onSuccess: () => { setDlg(null); setPick(''); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{dlg.field}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** The per-kind enable switches for column locks, in the record-locks settings page. Off by default; System Admin only, reason + step-up + If-Match. */
export function ColumnLockSettings({ testid }: { testid: string }) {
  const { t } = useTranslation();
  const settings = useColumnLockSettings();
  const save = useSaveColumnLockSettings();
  const [dlg, setDlg] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, boolean> | null>(null);
  const data = settings.data;
  const current: Record<string, boolean> = data?.enabled_by_kind ?? {};
  const kinds: RecordColumnKind[] = ['site', 'company', 'task', 'snag', 'document'];
  const shown = draft ?? current;
  return (
    <section className="my-3 rounded border border-line p-3" data-testid={testid} aria-label={t('column_locks.settings_title')}>
      <h3 className="mb-2 text-sm font-semibold">{t('column_locks.settings_title')}</h3>
      <p className="mb-2 text-sm text-mute">{t('column_locks.settings_note')}</p>
      <ul className="space-y-1 text-sm">
        {kinds.map((k) => (
          <li key={k} className="flex items-center gap-2">
            <input type="checkbox" data-testid={`${testid}-${k}`} checked={shown[k] === true} onChange={(e) => setDraft({ ...shown, [k]: e.target.checked })} />
            <span>{t(`column_locks.kind_${k}`)}</span>
          </li>
        ))}
      </ul>
      <button className="btn mt-2" data-testid={`${testid}-save`} disabled={!draft || !data} onClick={() => { setErr(null); setDlg(true); }}>{t('column_locks.save')}</button>
      {dlg && data && (
        <FormDialog open onClose={() => setDlg(false)} testid={`${testid}-dialog`} busy={save.isPending} error={err} title={t('column_locks.save_title')}
          onSubmit={(reason) => save.mutate({ settings: kinds.map((k) => ({ kind: k, enabled: shown[k] === true })), reason, version: data.version }, { onSuccess: () => { setDlg(false); setDraft(null); }, onError: (e) => setErr(errText(e, t)) })}>
          <p className="text-sm">{t('column_locks.settings_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
