import { ShieldOff, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMaskedFields, useSetMaskedFields, type MaskedFieldItem } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const SCOPES = ['ai', 'feed', 'both'] as const;
const FIELD_RE = /^[a-z][a-z0-9_]{0,59}$/;

/**
 * Settings > Data > Masked fields (migration 1843, spec docs/spec/field-masking.md): the one masking list the AI side and the BI feed share.
 * A masked field is omitted - never a placeholder - from the consumers its scope names. Sensitive fields ship masked ON (scope both).
 */
export function MaskedFields() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const q = useMaskedFields();
  const set = useSetMaskedFields();
  const [draft, setDraft] = useState<MaskedFieldItem[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="masking-loading" />;
  const cur = q.data;
  const v = draft ?? cur.fields;
  const upd = (i: number, part: Partial<MaskedFieldItem>) => setDraft(v.map((f, j) => (j === i ? { ...f, ...part } : f)));
  const dirty = JSON.stringify(v) !== JSON.stringify(cur.fields);
  const valid = v.length <= 200 && v.every((f) => FIELD_RE.test(f.field)) && new Set(v.map((f) => `${f.field}:${f.scope}`)).size === v.length;
  const body = (reason: string) => ({ version: cur.version, fields: v, reason });

  return (
    <section className="card space-y-4 p-4" data-testid="page-masked-fields">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ShieldOff size={16} aria-hidden />{t('masking.title')}</h2>
        <p className="text-sm text-mute">{t('masking.note')}</p>
      </div>

      <div className="space-y-2" data-testid="masking-list">
        {v.length === 0 && <p className="text-sm text-mute" data-testid="masking-empty">{t('masking.empty')}</p>}
        {v.map((f, i) => (
          <div key={i} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`masking-row-${i}`}>
            <input className="input w-48 mono" dir="ltr" data-testid={`masking-field-${i}`} value={f.field} aria-label={t('masking.field_label')} placeholder={t('masking.field_ph')}
              onChange={(e) => upd(i, { field: e.target.value.trim() })} aria-invalid={!FIELD_RE.test(f.field)} />
            <select className="input w-32" data-testid={`masking-scope-${i}`} aria-label={t('masking.scope_label')} value={f.scope} onChange={(e) => upd(i, { scope: e.target.value as MaskedFieldItem['scope'] })}>
              {SCOPES.map((sc) => <option key={sc} value={sc}>{t(`masking.scope_${sc}`)}</option>)}
            </select>
            <input className="input w-56" data-testid={`masking-note-${i}`} value={ar ? f.note_ar : f.note_en} maxLength={200} aria-label={t('masking.note_label')} placeholder={t('masking.note_ph')}
              onChange={(e) => upd(i, ar ? { note_ar: e.target.value } : { note_en: e.target.value })} />
            <button type="button" className="btn btn-ghost" data-testid={`masking-del-${i}`} aria-label={t('masking.remove')} onClick={() => setDraft(v.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></button>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button type="button" className="btn" data-testid="masking-add" disabled={v.length >= 200}
          onClick={() => setDraft([...v, { field: '', scope: 'both', note_en: '', note_ar: '' }])}><Plus size={14} aria-hidden className="me-1" />{t('masking.add')}</button>
        <button className="btn btn-accent" data-testid="masking-save" disabled={!dirty || !valid} onClick={() => setConfirm(true)}>{t('masking.save')}</button>
      </div>
      {!valid && dirty && <p className="text-xs text-red-600" data-testid="masking-invalid">{t('masking.invalid')}</p>}

      <UnsavedGuard scope="settings" dirty={dirty && valid} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {confirm && (
        <FormDialog open onClose={() => setConfirm(false)} testid="masking-dialog" title={t('masking.title')} busy={set.isPending} error={set.isError ? errText(set.error as never, t) : null}
          onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setConfirm(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('masking.confirm_set', { count: v.length })}</p>
        </FormDialog>
      )}
    </section>
  );
}
