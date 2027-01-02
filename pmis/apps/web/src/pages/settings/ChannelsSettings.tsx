import { Hash } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChannelFeatures } from '@/api/types';
import { useChannelsSettings, useSetChannelsSettings } from '@/api/msg';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Connect > Channels (M2 of the 2026-12-02 communication program; migration 2110, contract 0.15.2110). OFF by default: while off, no channel can
 * be created or changed and existing channels stay replyable until archived. Every option of the shape is editable here; a change takes a reason and a step-up
 * and is audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function ChannelsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useChannelsSettings(), set = useSetChannelsSettings();
  const [draft, setDraft] = useState<ChannelFeatures | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="cset-loading" />;
  const cur = q.data;
  const base: ChannelFeatures = { enabled: cur.enabled, max_members: cur.max_members, member_add: cur.member_add, allow_rename: cur.allow_rename, allow_archive: cur.allow_archive };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<ChannelFeatures>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'allow_rename' | 'allow_archive', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-channels-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Hash size={16} aria-hidden />{t('cset.title')}</h2>
        <p className="text-sm text-mute">{t('cset.note')}</p>
      </div>
      {toggle('enabled', 'cset-enabled', 'cset.enabled', 'cset.enabled_note')}
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('cset.membership')}</legend>
        <label className="flex items-center gap-2 text-sm">{t('cset.max_members')}
          <input type="number" min={3} max={500} className="input w-24" data-testid="cset-max-members" value={v.max_members ?? 50}
            onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n) && n >= 3) patch({ max_members: Math.min(500, Math.floor(n)) }); }} /></label>
        <label className="flex items-center gap-2 text-sm">{t('cset.member_add')}
          <Select className="input" data-testid="cset-member-add" value={v.member_add ?? 'creator_admin'} onChange={(e) => patch({ member_add: e.target.value as ChannelFeatures['member_add'] })}>
            <option value="creator_admin">{t('cset.member_add_creator')}</option>
            <option value="any_member">{t('cset.member_add_any')}</option>
          </Select></label>
      </fieldset>
      <fieldset className="space-y-2 rounded border border-line p-3" disabled={ro || !v.enabled}>
        <legend className="px-1 text-xs font-semibold text-mute">{t('cset.lifecycle')}</legend>
        {toggle('allow_rename', 'cset-rename', 'cset.rename', 'cset.rename_note')}
        {toggle('allow_archive', 'cset-archive', 'cset.archive', 'cset.archive_note')}
      </fieldset>
      <p className="text-xs text-mute" data-testid="cset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="cset-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="cset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('cset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="cset-dialog" title={t('cset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="cset-confirm">{t('cset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
