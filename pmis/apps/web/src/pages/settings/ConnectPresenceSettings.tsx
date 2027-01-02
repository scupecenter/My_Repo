import { CircleDot } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ConnectPresence } from '@/api/types';
import { useConnectPresenceSettings, useSetConnectPresenceSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Connect > Presence (migration 8072, contract 0.15.9875; design docs/spec/connect-presence.md). OFF by default: while off, no
 * presence is collected (the heartbeat writes no row) and no payload carries it. Every option of the shape is editable here; a change takes
 * a reason and a step-up and is audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ConnectPresenceSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useConnectPresenceSettings(), set = useSetConnectPresenceSettings();
  const [draft, setDraft] = useState<ConnectPresence | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="pres-loading" />;
  const cur = q.data;
  const base: ConnectPresence = { enabled: cur.enabled, away_after_minutes: cur.away_after_minutes, offline_grace_seconds: cur.offline_grace_seconds, default_visibility: cur.default_visibility, show_last_seen: cur.show_last_seen };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ConnectPresence>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-connect-presence-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><CircleDot size={16} aria-hidden />{t('pres.title')}</h2>
        <p className="text-sm text-mute">{t('pres.note')}</p>
      </div>
      <label aria-label={t('pres.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="pres-enabled" disabled={ro} checked={!!v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('pres.enabled')}</span><span className="block text-xs text-mute">{t('pres.enabled_note')}</span></span>
      </label>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('pres.options')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('pres.away_after')}
          <input type="number" min={1} max={60} className="input w-24" data-testid="pres-away-after" value={v.away_after_minutes ?? 10}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 1) patch({ away_after_minutes: Math.min(60, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('pres.away_after_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('pres.grace')}
          <input type="number" min={10} max={300} className="input w-24" data-testid="pres-grace" value={v.offline_grace_seconds ?? 60}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 10) patch({ offline_grace_seconds: Math.min(300, Math.floor(n)) }); }} />
          <span className="text-xs text-mute">{t('pres.grace_note')}</span></label>
        <label className="flex items-center gap-2 text-sm">{t('pres.default_visibility')}
          <Select className="input" data-testid="pres-default-visibility" value={v.default_visibility ?? 'organization'} onChange={(e) => patch({ default_visibility: e.target.value as ConnectPresence['default_visibility'] })}>
            <option value="everyone">{t('pres.vis_everyone')}</option>
            <option value="organization">{t('pres.vis_organization')}</option>
            <option value="nobody">{t('pres.vis_nobody')}</option>
          </Select></label>
        <label aria-label={t('pres.show_last_seen')} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" data-testid="pres-show-last-seen" checked={!!v.show_last_seen} onChange={(e) => patch({ show_last_seen: e.target.checked })} />
          <span><span className="font-semibold">{t('pres.show_last_seen')}</span><span className="block text-xs text-mute">{t('pres.show_last_seen_note')}</span></span>
        </label>
      </fieldset>
      <p className="text-xs text-mute" data-testid="pres-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="pres-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="pres-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('pres.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="pres-dialog" title={t('pres.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="pres-confirm">{t('pres.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
