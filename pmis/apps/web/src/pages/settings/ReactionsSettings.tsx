import { SmilePlus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MessagingReactions } from '@/api/types';
import { useReactionsSettings, useSetReactionsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

/**
 * Settings > Connect > Reactions (migration 8067, contract 0.15.9861; design docs/spec/connect-reactions.md). OFF by default: while off, no reaction can
 * be added and the thread read carries none. Every option of the shape is editable here; a change takes a reason and a step-up and is audited
 * (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ReactionsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useReactionsSettings(), set = useSetReactionsSettings();
  const [draft, setDraft] = useState<MessagingReactions | null>(null);
  const [emojisText, setEmojisText] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="rset-loading" />;
  const cur = q.data;
  const base: MessagingReactions = { enabled: cur.enabled, allowed_emojis: cur.allowed_emojis, max_reactors_per_message: cur.max_reactors_per_message, notify_author: cur.notify_author };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<MessagingReactions>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'notify_author', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-reactions-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><SmilePlus size={16} aria-hidden />{t('rset.title')}</h2>
        <p className="text-sm text-mute">{t('rset.note')}</p>
      </div>
      {toggle('enabled', 'rset-enabled', 'rset.enabled', 'rset.enabled_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('rset.emojis')}</legend>
        <label className="block text-sm">{t('rset.allowed_emojis')}
          <input type="text" className="input mt-1" data-testid="rset-emojis" value={emojisText ?? (v.allowed_emojis ?? []).join(' ')}
            onChange={(e) => {
              const raw = e.target.value;
              setEmojisText(raw);
              const list = [...raw].join('').split(/\s+/u).filter((x) => x.length > 0).slice(0, 40);
              patch({ allowed_emojis: list });
            }} />
          <span className="block text-xs text-mute">{t('rset.allowed_emojis_note')}</span></label>
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('rset.limits')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('rset.max_reactors')}
          <input type="number" min={1} max={100} className="input w-24" data-testid="rset-max-reactors" value={v.max_reactors_per_message ?? 20}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ max_reactors_per_message: Math.min(100, Math.floor(n)) }); }} /></label>
        {toggle('notify_author', 'rset-notify', 'rset.notify', 'rset.notify_note')}
      </fieldset>
      <p className="text-xs text-mute" data-testid="rset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="rset-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="rset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('rset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="rset-dialog" title={t('rset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setEmojisText(null); } })}>
          <p className="text-sm text-mute" data-testid="rset-confirm">{t('rset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
