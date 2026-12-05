import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetVideoLink, useVideoLinkSetting } from '@/api/videoLink';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

export const videoLinkUrlOk = (u: string) => u.trim() === '' || (/^https:\/\/[^\s]+$/i.test(u.trim()) && u.trim().length <= 500);

/** Settings, Alerts, Video meeting link (migration 8031, AH-52). One https link shown as "Join video meeting" on meeting records. Off by default. System Admin only. */
export function VideoLinkScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useVideoLinkSetting(), set = useSetVideoLink();
  const [draft, setDraft] = useState<{ enabled: boolean; url: string } | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <section className="card p-4" data-testid="page-videolink"><QueryFallback queries={[q]} testid="videolink-loading" /></section>;
  const cur = draft ?? { enabled: q.data.enabled, url: q.data.url };
  const invalid = !videoLinkUrlOk(cur.url) || (cur.enabled && cur.url.trim() === '');
  const body = (reason: string) => ({ version: q.data!.version, body: { enabled: cur.enabled, url: cur.url.trim(), reason } });
  return (
    <section className="card space-y-3 p-4" data-testid="page-videolink">
      <h2 className="font-bold">{t('videoLink.title')}</h2>
      <p className="text-sm text-mute">{t('videoLink.note')}</p>
      <p className="mono text-xs text-mute" data-testid="videolink-version">{t('scopeMatch.version', { version: q.data.version })}{draft && <span className="chip ms-2">{t('scopeMatch.unsaved')}</span>}</p>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="videolink-enabled" checked={cur.enabled} onChange={(e) => setDraft({ ...cur, enabled: e.target.checked })} />{t('videoLink.enabled')}
      </label>
      <label className="block text-sm">{t('videoLink.url')}
        <input className="input mt-1 w-full" dir="ltr" data-testid="videolink-url" maxLength={500} placeholder="https://" value={cur.url} onChange={(e) => setDraft({ ...cur, url: e.target.value })} />
      </label>
      {invalid && <p className="text-sm text-late" role="alert" data-testid="videolink-invalid">{t('videoLink.invalid')}</p>}
      <button className="btn btn-accent" data-testid="videolink-save" disabled={!draft || invalid} onClick={() => setOpen(true)}>{t('scopeMatch.save')}</button>
      <UnsavedGuard scope="settings" dirty={!!draft} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => set.mutate(body(reason), { onSuccess: () => res(true), onError: () => res(false) }))} />
      {open && <FormDialog open onClose={() => setOpen(false)} testid="videolink-dialog" title={t('videoLink.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
        onSubmit={(reason) => set.mutate(body(reason), { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />}
    </section>
  );
}
