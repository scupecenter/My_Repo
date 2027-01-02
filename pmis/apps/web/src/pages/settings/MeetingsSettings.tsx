import { CalendarDays } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingFeatures } from '@/api/types';
import { useMeetingsSettings, useSetMeetingsSettings } from '@/api/mt';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { Select } from '@/components/ui/Select';

/**
 * Settings > Connect > Meetings (M3 of the 2026-12-02 communication program; migration 2120, contract 0.15.2120). OFF by default:
 * while off, no meeting can be created or changed. Every option of the shape is editable here; a change takes a reason and a step-up
 * and is audited (who, when, old and new value). Read-only without the admin.settings right.
 */
export function MeetingsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useMeetingsSettings(), set = useSetMeetingsSettings();
  const [draft, setDraft] = useState<MeetingFeatures | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="metset-loading" />;
  const cur = q.data;
  const base: MeetingFeatures = { enabled: cur.enabled, allow_join_links: cur.allow_join_links, allow_maybe: cur.allow_maybe, minutes_edit: cur.minutes_edit };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<MeetingFeatures>) => setDraft({ ...v, ...p });
  const toggle = (key: 'enabled' | 'allow_join_links' | 'allow_maybe', testid: string, label: string, note?: string) => (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" data-testid={testid} disabled={ro || (key !== 'enabled' && !v.enabled)} checked={!!v[key]} onChange={(e) => patch({ [key]: e.target.checked })} />
      <span><span className="font-semibold">{t(label)}</span>{note && <span className="block text-xs text-mute">{t(note)}</span>}</span>
    </label>
  );
  return (
    <section className="card space-y-4 p-4" data-testid="page-meetings-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><CalendarDays size={16} aria-hidden />{t('metset.title')}</h2>
        <p className="text-sm text-mute">{t('metset.note')}</p>
      </div>
      {toggle('enabled', 'metset-enabled', 'metset.enabled', 'metset.enabled_note')}
      {toggle('allow_join_links', 'metset-join', 'metset.join', 'metset.join_note')}
      {toggle('allow_maybe', 'metset-maybe', 'metset.maybe', 'metset.maybe_note')}
      <label className="flex items-center gap-2 text-sm">{t('metset.minutes_edit')}
        <Select className="input" data-testid="metset-minutes-edit" disabled={ro || !v.enabled} value={v.minutes_edit} onChange={(e) => patch({ minutes_edit: e.target.value as MeetingFeatures['minutes_edit'] })}>
          <option value="organizer">{t('metset.minutes_organizer')}</option>
          <option value="participants">{t('metset.minutes_participants')}</option>
        </Select></label>
      <p className="text-xs text-mute" data-testid="metset-updated">
        {cur.updated_by && cur.updated_at ? t('threads.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('threads.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="metset-readonly">{t('threads.readonly')}</p>
        : <button type="button" className="btn btn-accent" data-testid="metset-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('metset.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="metset-dialog" title={t('metset.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, value: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="metset-confirm">{t('metset.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
