import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MessagingFeatures } from '@/api/types';
import { useMessagingSettings, useSetMessagingSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Omit<MessagingFeatures, 'allowed_attachment_types'> & { allowed_attachment_types: string };

const toDraft = (f: MessagingFeatures): Draft => ({ ...f, allowed_attachment_types: (f.allowed_attachment_types ?? []).join(', ') });
const fromDraft = (d: Draft): MessagingFeatures => ({ ...d, allowed_attachment_types: d.allowed_attachment_types.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean) });

/**
 * Settings > Connect > Messaging (M1 of the 2026-12-02 communication program; migration 8056, contract 0.15.8056). OFF by default: while off, messaging behaves
 * exactly as migration 0011 left it (the direct-manager rule). Every option of the shape is editable here; a change takes a reason and a step-up and is audited
 * (who, when, old and new value). Read-only without the admin.settings right.
 */
export function MessagingSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMessagingSettings(), set = useSetMessagingSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="mset-loading" />;
  const cur = q.data;
  const base = toDraft(cur);
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const num = (s: string, d: number | undefined) => { const n = Number(s); return Number.isFinite(n) && n >= 1 ? Math.floor(n) : (d ?? 1); };
  const numField = (key: 'edit_window_minutes' | 'delete_window_minutes' | 'max_body_length' | 'max_attachments_per_message' | 'max_attachment_size_mb' | 'max_record_links' | 'retention_days', testid: string, label: string, max = 100000) => (
    <label className="flex items-center gap-2 text-sm">{t(label)}
      <input type="number" min={1} max={max} className="input w-24" data-testid={testid} value={v[key] ?? ''} onChange={(e) => patch({ [key]: num(e.target.value, v[key]) })} /></label>
  );
  const toggle = (key: 'enabled' | 'allow_edit' | 'allow_delete' | 'allow_forward' | 'allow_record_links' | 'show_read_state', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-messaging-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><MessagesSquare size={16} aria-hidden />{t('mset.title')}</h2>
        <p className="text-sm text-mute">{t('mset.note')}</p>
      </div>
      {toggle('enabled', 'mset-enabled', 'mset.enabled', 'mset.enabled_note')}
      {toggle('show_read_state', 'mset-read', 'mset.read', 'mset.read_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.attachments')}</legend>
        {numField('max_attachments_per_message', 'mset-att-count', 'mset.att_count', 20)}
        {numField('max_attachment_size_mb', 'mset-att-max', 'mset.att_max_mb', 50)}
        <label className="flex flex-col gap-1 text-sm">{t('mset.att_types')}
          <input className="input" data-testid="mset-att-types" value={v.allowed_attachment_types} onChange={(e) => patch({ allowed_attachment_types: e.target.value })} />
          <span className="text-xs text-mute">{t('mset.att_types_note')}</span></label>
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.links')}</legend>
        {toggle('allow_record_links', 'mset-links-enabled', 'mset.links_enabled')}
        {numField('max_record_links', 'mset-links-max', 'mset.links_max', 20)}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.retention')}</legend>
        {numField('retention_days', 'mset-retention-days', 'mset.retention_days', 100000)}
        <p className="text-xs text-mute">{t('mset.retention_note')}</p>
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.editing')}</legend>
        {toggle('allow_edit', 'mset-edit-enabled', 'mset.edit_enabled')}
        {numField('edit_window_minutes', 'mset-edit-window', 'mset.edit_window', 1440)}
        {toggle('allow_delete', 'mset-del-enabled', 'mset.del_enabled')}
        {numField('delete_window_minutes', 'mset-del-window', 'mset.del_window', 1440)}
        {toggle('allow_forward', 'mset-fwd', 'mset.fwd', 'mset.fwd_note')}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.composing')}</legend>
        {numField('max_body_length', 'mset-body-max', 'mset.body_max', 50000)}
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('mset.recipient_display')}</legend>
        <p className="text-xs text-mute">{t('mset.recipient_display_note')}</p>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="mset-rd" data-testid="mset-rd-emp" checked={(v.recipient_id_display ?? 'employee_id') === 'employee_id'} onChange={() => patch({ recipient_id_display: 'employee_id' })} />{t('mset.rd_emp')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" name="mset-rd" data-testid="mset-rd-email" checked={v.recipient_id_display === 'email'} onChange={() => patch({ recipient_id_display: 'email' })} />{t('mset.rd_email')}</label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="mset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="mset-readonly">{t('threads.readonly')}</p>
        : <button className="btn btn-accent" data-testid="mset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('mset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: fromDraft(v), reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="mset-dialog" title={t('mset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: fromDraft(v), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="mset-confirm">{t('mset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
