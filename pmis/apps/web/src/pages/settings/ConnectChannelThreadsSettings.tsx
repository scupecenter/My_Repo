import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectChannelThreads } from '@/api/types';
import { useConnectChannelThreadsSettings, useSetConnectChannelThreadsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Channel threads (migration 8071, contract 0.15.9866; design docs/spec/connect-channel-threads.md). OFF by default:
 * while off, no thread action or mark shows and the thread doors refuse every request. Every option of the shape is editable here; a change
 * takes a reason and a step-up and is audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ConnectChannelThreadsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectChannelThreadsSettings(), set = useSetConnectChannelThreadsSettings();
  const [draft, setDraft] = useState<ConnectChannelThreads | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cth-loading" />;
  const cur = q.data;
  const base: ConnectChannelThreads = { enabled: cur.enabled, follow_on_reply: cur.follow_on_reply, follow_on_start: cur.follow_on_start, follow_on_mention: cur.follow_on_mention, show_reply_marks_in_flow: cur.show_reply_marks_in_flow, max_thread_panel_messages: cur.max_thread_panel_messages };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectChannelThreads>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'follow_on_reply' | 'follow_on_start' | 'follow_on_mention' | 'show_reply_marks_in_flow', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-channel-threads-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><MessagesSquare size={16} aria-hidden />{t('cth.title')}</h2>
        <p className="text-sm text-mute">{t('cth.note')}</p>
      </div>
      {toggle('enabled', 'cth-enabled', 'cth.enabled', 'cth.enabled_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('cth.follows')}</legend>
        {toggle('follow_on_start', 'cth-follow-start', 'cth.follow_on_start', 'cth.follow_on_start_note')}
        {toggle('follow_on_reply', 'cth-follow-reply', 'cth.follow_on_reply', 'cth.follow_on_reply_note')}
        {toggle('follow_on_mention', 'cth-follow-mention', 'cth.follow_on_mention', 'cth.follow_on_mention_note')}
        {toggle('show_reply_marks_in_flow', 'cth-show-marks', 'cth.show_marks', 'cth.show_marks_note')}
        <label className="flex items-center gap-2 text-sm">{t('cth.max_panel')}
          <input type="number" min={50} max={1000} className="input w-24" data-testid="cth-max-panel" value={v.max_thread_panel_messages ?? 200}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 50) patch({ max_thread_panel_messages: Math.min(1000, Math.floor(n)) }); }} /></label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="cth-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="cth-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="cth-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('cth.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cth-dialog" title={t('cth.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="cth-confirm">{t('cth.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
