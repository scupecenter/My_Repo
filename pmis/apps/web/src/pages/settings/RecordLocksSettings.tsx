import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errText } from '@/components/FormDialog';
import { useRecordLocksSettings, useSaveRecordLocksSettings, type RecordLocksSettings } from '@/api/recordLocksSettings';

const ALL_KINDS = ['site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk'] as const;

/**
 * Migration 10020 (L4-1): Settings > Registers > Record locks — the master switch for locks on sites,
 * companies, tasks, snags, documents and PMO objects, with the excluded kinds, the default expiry, the
 * stale review window, the follower notification switch and who may lock. Off by default; while off no
 * write is ever refused whatever locks exist. Every save needs a reason and a step-up and is audited.
 */
export function RecordLocksSettings() {
  const { t } = useTranslation();
  const q = useRecordLocksSettings();
  const save = useSaveRecordLocksSettings();
  const [form, setForm] = useState<RecordLocksSettings | null>(null);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (q.data && !form) setForm(q.data); }, [q.data, form]);
  if (q.isPending || !form) return <p className="text-mute">{t('common.loading')}</p>;
  if (q.isError) return <p role="alert">{errText(q.error, t)}</p>;
  const toggleKind = (k: string) =>
    setForm({ ...form, excluded_kinds: form.excluded_kinds.includes(k) ? form.excluded_kinds.filter((x) => x !== k) : [...form.excluded_kinds, k] });
  const submit = () => {
    setErr(null);
    save.mutate(
      { value: { enabled: form.enabled, excluded_kinds: form.excluded_kinds, default_expiry_days: form.default_expiry_days, stale_review_days: form.stale_review_days, notify_followers: form.notify_followers, who_may_lock: form.who_may_lock }, reason, version: form.version },
      { onError: (e) => setErr(errText(e, t)) },
    );
  };
  return (
    <section aria-label={t('record_locks.title')} data-testid="record-locks-settings">
      <h2 className="text-base font-semibold">{t('record_locks.title')}</h2>
      <p className="text-sm text-mute">{t('record_locks.note')}</p>
      <div className="mt-3 space-y-3 text-sm">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          {t('record_locks.enabled')}
        </label>
        <fieldset>
          <legend className="font-semibold">{t('record_locks.excluded_kinds')}</legend>
          <p className="text-mute">{t('record_locks.excluded_hint')}</p>
          <div className="mt-1 flex flex-wrap gap-3">
            {ALL_KINDS.map((k) => (
              <label key={k} className="flex items-center gap-1">
                <input type="checkbox" checked={form.excluded_kinds.includes(k)} onChange={() => toggleKind(k)} />
                {t(`record_locks.kind_${k}`)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2">
          {t('record_locks.default_expiry_days')}
          <input type="number" className="input w-24" min={1} max={3650} value={form.default_expiry_days ?? ''} placeholder={t('record_locks.no_expiry')}
            onChange={(e) => setForm({ ...form, default_expiry_days: e.target.value === '' ? null : Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2">
          {t('record_locks.stale_review_days')}
          <input type="number" className="input w-24" min={1} max={3650} value={form.stale_review_days}
            onChange={(e) => setForm({ ...form, stale_review_days: Number(e.target.value) })} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={form.notify_followers} onChange={(e) => setForm({ ...form, notify_followers: e.target.checked })} />
          {t('record_locks.notify_followers')}
        </label>
        <label className="flex items-center gap-2">
          {t('record_locks.who_may_lock')}
          <select className="input" value={form.who_may_lock} onChange={(e) => setForm({ ...form, who_may_lock: e.target.value as 'scope_admin' | 'sysadmin_only' })}>
            <option value="scope_admin">{t('record_locks.who_scope_admin')}</option>
            <option value="sysadmin_only">{t('record_locks.who_sysadmin_only')}</option>
          </select>
        </label>
        <label className="block">
          {t('common.reason')}
          <input className="input mt-1 w-full" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="record-locks-settings-reason" />
        </label>
        {err && <p role="alert">{err}</p>}
        <button className="btn" data-testid="record-locks-settings-save" disabled={save.isPending || reason.trim().length < 3} onClick={submit}>
          {t('common.save')}
        </button>
      </div>
    </section>
  );
}
