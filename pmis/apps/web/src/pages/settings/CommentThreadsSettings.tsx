import { PageBarSlot, useInSettingsShell } from './SettingsShell';
import { MessagesSquare } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCommentThreadSettings, useSetCommentThreadSettings } from '@/api/x';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useSettingsPageBar } from './SettingsShell';

type Draft = { enabled: boolean; notify_parent_author: boolean };

/**
 * Settings > Alerts > Comment threads (N-062; migration 0833, contract 0.15.833). On by default. When on, a comment can be answered (one level of replies) and can be about
 * one field of the record. Off refuses new replies and field comments; existing comments read as before. A System Admin changes it with a reason and a step-up (audited).
 */
export function CommentThreadsSettings() {
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the card keeps its own buttons
  const inShell = useInSettingsShell();
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useCommentThreadSettings(), set = useSetCommentThreadSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own Save button
  const inShell = useSettingsPageBar({ enabled: q.data?.can_edit ?? false, dirty: (!!draft && !!q.data && JSON.stringify(draft) !== JSON.stringify({ enabled: q.data.enabled, notify_parent_author: q.data.notify_parent_author })), saving: set.isPending, saveTestId: 'threads-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
  if (!q.data) return <QueryFallback queries={[q]} testid="threads-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, notify_parent_author: cur.notify_parent_author };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-comment-threads">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><MessagesSquare size={16} aria-hidden />{t('threads.title')}</h2>
        <p className="text-sm text-mute">{t('threads.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="threads-enabled" disabled={ro} checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('threads.enabled')}</span><span className="block text-xs text-mute">{t('threads.enabled_note')}</span></span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="threads-notify" disabled={ro || !v.enabled} checked={v.notify_parent_author} onChange={(e) => patch({ notify_parent_author: e.target.checked })} />
        <span><span className="font-semibold">{t('threads.notify')}</span><span className="block text-xs text-mute">{t('threads.notify_note')}</span></span>
      </label>
      <p className="text-xs text-mute" data-testid="threads-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="threads-readonly">{t('threads.readonly')}</p>
        : (inShell ? <PageBarSlot id="threads" dirty={dirty} saveDisabled={false} saveTestId="threads-save" onSave={() => setOpen(true)} onDiscard={() => setDraft(null)} /> : <button className="btn btn-accent" data-testid="threads-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>)}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('threads.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="threads-dialog" title={t('threads.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="threads-confirm">{t('threads.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
