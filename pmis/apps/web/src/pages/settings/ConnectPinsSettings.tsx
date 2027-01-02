import { Pin } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectPins } from '@/api/types';
import { useConnectPinsSettings, useSetConnectPinsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Connect > Pins (migration 8069, contract 0.15.9864; design docs/spec/connect-pins.md). OFF by default: while off, no pin action shows
 * and the pin doors refuse every request. Every option of the shape is editable here; a change takes a reason and a step-up and is audited (who,
 * when, old and new value). Read-only without the admin.settings right.
 */
export function ConnectPinsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectPinsSettings(), set = useSetConnectPinsSettings();
  const [draft, setDraft] = useState<ConnectPins | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="pins-loading" />;
  const cur = q.data;
  const base: ConnectPins = { enabled: cur.enabled, max_pinned_messages_per_thread: cur.max_pinned_messages_per_thread, max_pinned_threads_per_user: cur.max_pinned_threads_per_user, channel_pinners: cur.channel_pinners, show_pin_event_in_thread: cur.show_pin_event_in_thread };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectPins>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'show_pin_event_in_thread', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-pins-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Pin size={16} aria-hidden />{t('pins.title')}</h2>
        <p className="text-sm text-mute">{t('pins.note')}</p>
      </div>
      {toggle('enabled', 'pins-enabled', 'pins.enabled', 'pins.enabled_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('pins.limits')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('pins.max_messages')}
          <input type="number" min={1} max={100} className="input w-24" data-testid="pins-max-messages" value={v.max_pinned_messages_per_thread ?? 20}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_pinned_messages_per_thread: Math.min(100, Math.floor(n)) }); }} /></label>
        <label className="flex items-center gap-2 text-sm">{t('pins.max_threads')}
          <input type="number" min={1} max={50} className="input w-24" data-testid="pins-max-threads" value={v.max_pinned_threads_per_user ?? 10}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_pinned_threads_per_user: Math.min(50, Math.floor(n)) }); }} /></label>
        <label className="flex items-center gap-2 text-sm">{t('pins.channel_pinners')}
          <Select className="input" data-testid="pins-channel-pinners" value={v.channel_pinners ?? 'admins'} onChange={(e) => patch({ channel_pinners: e.target.value as ConnectPins['channel_pinners'] })}>
            <option value="admins">{t('pins.pinners_admins')}</option>
            <option value="everyone">{t('pins.pinners_everyone')}</option>
          </Select></label>
        <p className="text-xs text-mute">{t('pins.channel_pinners_note')}</p>
        {toggle('show_pin_event_in_thread', 'pins-show-event', 'pins.show_event', 'pins.show_event_note')}
      </fieldset>
      <p className="text-xs text-mute" data-testid="pins-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="pins-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="pins-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('pins.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pins-dialog" title={t('pins.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="pins-confirm">{t('pins.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
