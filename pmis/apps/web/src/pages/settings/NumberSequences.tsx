import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNumberSequences, useSaveNumberSequence, type SequencePatch } from '@/api/numberSequences';
import type { NumberSequence } from '@/api/types';
import { InlinePanel } from '@/components/InlinePanel';
import { StandardTable, type StdCol } from '@/components/StandardTable';
import { EmptyState, QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { useMe } from '@/api/hooks';
import { isAdmin } from '@/lib/perm';
import { registerErrorMessage } from '@/lib/registerErrors';

type Form = { pattern: string; reset: 'never' | 'yearly'; next_value: string; region_code: string; is_active: boolean };
const formOf = (s: NumberSequence): Form => ({ pattern: s.pattern, reset: s.reset, next_value: String(s.next_value), region_code: s.region_code ?? '', is_active: s.is_active !== false });

/**
 * Settings, Documents, Numbering (Q106): the numbering sequences (DN, RN, PL, OPEN, ADJ and the forms) with their next number. The System Admin or a
 * delegate of settings edit changes the pattern, the reset, the next value, the region code and the active flag, with a reason; the database function checks
 * the pattern, the version and writes the audit. Nothing is deleted, and a new sequence is not made here.
 */
export function NumberSequences() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useNumberSequences();
  const save = useSaveNumberSequence();
  const admin = isAdmin(useMe(true).data);
  const [row, setRow] = useState<NumberSequence | null>(null);
  const [f, setF] = useState<Form | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="seq-loading" />;
  const open = (s: NumberSequence) => { setRow(s); setF(formOf(s)); save.reset(); };
  const close = () => { setRow(null); setF(null); };
  const diff = (s: NumberSequence, x: Form): SequencePatch => {
    const p: SequencePatch = {}, o = formOf(s);
    if (x.pattern !== o.pattern) p.pattern = x.pattern.trim();
    if (x.reset !== o.reset) p.reset = x.reset;
    if (x.next_value !== o.next_value) p.next_value = Number(x.next_value);
    if (x.region_code !== o.region_code) p.region_code = x.region_code.trim() === '' ? null : x.region_code.trim().toUpperCase();
    if (x.is_active !== o.is_active) p.is_active = x.is_active;
    return p;
  };
  const patch = row && f ? diff(row, f) : {};
  const badNext = !!f && !/^[1-9][0-9]{0,8}$/.test(f.next_value.trim());
  return (
    <section className="card space-y-3 p-4" data-testid="page-number-sequences">
      <h2 className="font-bold">{t('seq.title')}</h2>
      <p className="text-sm text-mute">{t('seq.note')}</p>
      <div className="overflow-x-auto">
        {!!q.data.length && <StandardTable<NumberSequence> screen="settings-number-sequences" testid="seq" cols={([
          { id: 'key', label: t('seq.col_key'), w: 120, cell: (s) => <span className="mono" dir="ltr">{s.key}</span>, text: (s) => s.key },
          { id: 'for', label: t('seq.col_for'), w: 160, cell: (s) => <>{(s.record_type ?? s.form_kind ?? '').toUpperCase()}{s.region_code ? ` · ${s.region_code}` : ''}</>, text: (s) => `${(s.record_type ?? s.form_kind ?? '').toUpperCase()}${s.region_code ? ` · ${s.region_code}` : ''}` },
          { id: 'pattern', label: t('seq.col_pattern'), w: 160, cell: (s) => <span className="mono" dir="ltr">{s.pattern}</span>, text: (s) => s.pattern },
          { id: 'reset', label: t('seq.col_reset'), w: 100, cell: (s) => <>{t(`seq.reset_${s.reset}`)}</>, text: (s) => t(`seq.reset_${s.reset}`) },
          { id: 'next', label: t('seq.col_next'), w: 80, cell: (s) => <span dir="ltr">{s.next_value}</span>, text: (s) => String(s.next_value) },
          { id: 'preview', label: t('seq.col_preview'), w: 140, cell: (s) => <span className="mono" dir="ltr">{s.next_preview ?? '—'}</span>, text: (s) => s.next_preview ?? '' },
          { id: 'active', label: t('seq.col_active'), w: 80, cell: (s) => <>{t(s.is_active === false ? 'wh.no' : 'wh.yes')}</>, text: (s) => t(s.is_active === false ? 'wh.no' : 'wh.yes') },
          { id: 'actions', label: '', w: 90, action: true, cell: (s) => <span className="text-end">{admin && <button className="btn" data-testid={`seq-edit-${s.key}`} onClick={() => open(s)}>{t('common.edit')}</button>}</span>, text: () => '' },
        ] as StdCol<NumberSequence>[])} rows={q.data} rowId={(s) => s.key} rowTestId={(s) => `seq-row-${s.key}`}
          empty={t('seq.empty')} exportName="number-sequences" noun="records" />}
      </div>
      {!q.data.length && <EmptyState testid="seq-empty" title={t('seq.empty')} hint={t('seq.empty_hint')} />}
      {row && f && (
        <InlinePanel testid="seq-panel" title={t('seq.edit_title', { key: row.key })} onClose={close} busy={save.isPending} disabled={Object.keys(patch).length === 0 || badNext || f.pattern.trim() === ''}
          error={save.isError ? registerErrorMessage(t, save.error) : null}
          onSubmit={(reason) => save.mutate({ key: row.key, version: row.version, patch, reason }, { onSuccess: () => { toast(t('settings.audited')); close(); } })}>
          <div className="grid gap-3 md:grid-cols-2">
            <label className="text-sm font-semibold">{t('seq.col_pattern')}
              <input className="input mono mt-1" dir="ltr" data-testid="seq-pattern" value={f.pattern} onChange={(e) => setF({ ...f, pattern: e.target.value })} />
              <span className="mt-1 block text-xs font-normal text-mute">{t('seq.pattern_help')}</span>
            </label>
            <label className="text-sm font-semibold">{t('seq.col_reset')}
              <select className="input mt-1" data-testid="seq-reset" value={f.reset} onChange={(e) => setF({ ...f, reset: e.target.value as Form['reset'] })}>
                <option value="yearly">{t('seq.reset_yearly')}</option><option value="never">{t('seq.reset_never')}</option>
              </select>
            </label>
            <label className="text-sm font-semibold">{t('seq.col_next')}
              <input className="input mt-1" dir="ltr" inputMode="numeric" data-testid="seq-next" aria-invalid={badNext} value={f.next_value} onChange={(e) => setF({ ...f, next_value: e.target.value })} />
              <span className="mt-1 block text-xs font-normal text-mute">{t('seq.next_help')}</span>
            </label>
            <label className="text-sm font-semibold">{t('seq.region_code')}
              <input className="input mono mt-1" dir="ltr" data-testid="seq-region" value={f.region_code} onChange={(e) => setF({ ...f, region_code: e.target.value })} />
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" data-testid="seq-active" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />{t('seq.col_active')}</label>
          </div>
        </InlinePanel>
      )}
    </section>
  );
}
