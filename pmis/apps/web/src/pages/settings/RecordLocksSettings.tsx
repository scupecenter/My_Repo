import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApiError } from '@/api/client';
import { useRecordLocksSetting, useSetRecordLocks } from '@/api/recordLocks';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

interface Draft { enabled: boolean; excluded_kinds: string[] }

/**
 * Settings, Registers (migration 1116, contract 0.15.1116): locks on records of the catalogue kinds. A switch, off by default (nothing is refused while it is off), and the
 * kinds left out. System Admin only; saving needs a reason and step-up. Register records and warehouse items keep their own locks.
 */
export function RecordLocksSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useRecordLocksSetting(), set = useSetRecordLocks();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && q.error instanceof ApiError && q.error.status === 403) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="record-locks-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, excluded_kinds: cur.excluded_kinds };
  const d = draft ?? base;
  const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(base);
  const toggle = (kind: string, on: boolean) => setDraft({ ...d, excluded_kinds: on ? d.excluded_kinds.filter((x) => x !== kind) : [...d.excluded_kinds.filter((x) => x !== kind), kind] });
  return (
    <section className="card space-y-3 p-4" data-testid="page-record-locks">
      <h2 className="font-bold">{t('recordLocks.title')}</h2>
      <p className="text-sm text-mute">{t('recordLocks.note')}</p>
      <p className="mono text-xs text-mute" data-testid="record-locks-version">{t('scopeMatch.version', { version: cur.version })}{dirty && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="record-locks-enabled" checked={d.enabled} onChange={(e) => setDraft({ ...d, enabled: e.target.checked })} />{t('recordLocks.enabled')}</label>
      <fieldset className="space-y-1" data-testid="record-locks-kinds"><legend className="text-sm font-semibold">{t('recordLocks.kinds')}</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {cur.kinds.map((k) => (
            <label key={k} className="flex items-center gap-1 text-sm"><input type="checkbox" data-testid={`record-locks-kind-${k}`} checked={!d.excluded_kinds.includes(k)} onChange={(e) => toggle(k, e.target.checked)} />{t(`recordLocks.kind_${k}`, { defaultValue: k })}</label>
          ))}
        </div>
      </fieldset>
      <button className="btn btn-accent" data-testid="record-locks-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="record-locks-dialog" title={t('recordLocks.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, reason, enabled: d.enabled, excluded_kinds: d.excluded_kinds }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('recordLocks.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
