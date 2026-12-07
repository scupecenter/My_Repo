import { CalendarClock, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  type ChannelPreset, type DueSummarySettings, type NotificationChannel, type NotificationPreset,
  useMyDueSummary, useMyNotificationPrefs, useMyNotificationPresets, useSaveDueSummary, useSetNotificationPreset,
} from '@/api/notificationPersonal';
import { errText } from '@/components/FormDialog';
import { ErrorState, LoadingSkeleton } from '@/components/States';
import { useToast } from '@/components/Toast';

const PRESETS: NotificationPreset[] = ['default', 'focused', 'mentions', 'custom', 'off'];

/**
 * Profile > Notification presets and daily summary (FT-24, contract 0.15.4269): one preset per channel (Default, Focused, Mentions only, Custom, off) and an
 * optional daily due-date summary e-mail. Both are off or "Default" until a person chooses, so nothing changes by itself. Own rows only.
 */
export function NotificationPresetsSection() {
  const { t } = useTranslation();
  const presets = useMyNotificationPresets();
  const due = useMyDueSummary();
  if (presets.isLoading || due.isLoading) return <LoadingSkeleton />;
  if (presets.isError || due.isError || !presets.data || !due.data) return <ErrorState onRetry={() => { void presets.refetch(); void due.refetch(); }} />;
  return (
    <section className="card space-y-5 p-4 lg:col-span-2" id="notification-presets" data-testid="profile-presets">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><SlidersHorizontal size={18} aria-hidden />{t('ntp.title')}</h2>
        <p className="mt-1 text-sm text-mute">{t('ntp.note')}</p>
      </div>
      <div className="space-y-3">
        {presets.data.map((c) => <ChannelRow key={`${c.channel}-${c.version}`} c={c} />)}
      </div>
      <DueSummary key={due.data.version} s={due.data} />
    </section>
  );
}

function ChannelRow({ c }: { c: ChannelPreset }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const toast = useToast();
  const save = useSetNotificationPreset();
  const prefs = useMyNotificationPrefs();
  const [choice, setChoice] = useState<NotificationPreset>(c.preset);
  const [custom, setCustom] = useState<Record<string, boolean>>(c.types);
  const catalogue = (prefs.data?.types ?? []).filter((x) => !x.mandatory);
  const dirty = choice !== c.preset || (choice === 'custom' && JSON.stringify(custom) !== JSON.stringify(c.types));
  const noneOn = choice === 'custom' && !Object.values(custom).some(Boolean);
  const apply = () => save.mutate(
    { version: c.version, body: { channel: c.channel, preset: choice, ...(choice === 'custom' ? { types: Object.fromEntries(catalogue.map((x) => [x.code, custom[x.code] === true])) } : {}) } },
    { onSuccess: () => toast(t('profile.saved')) },
  );
  const serverSide = c.channel === 'inbox' || c.channel === 'email';
  return (
    <div className="rounded-md border border-line p-3" data-testid={`ntp-channel-${c.channel}`}>
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-32 font-medium">{t(`ntp.ch_${c.channel as NotificationChannel}`)}</span>
        <select className="input" aria-label={t(`ntp.ch_${c.channel}`)} data-testid={`ntp-select-${c.channel}`} value={choice} onChange={(e) => setChoice(e.target.value as NotificationPreset)}>
          {PRESETS.map((p) => <option key={p} value={p}>{t(`ntp.preset_${p}`)}</option>)}
        </select>
        <button type="button" className="btn btn-accent" data-testid={`ntp-apply-${c.channel}`} disabled={!dirty || noneOn || save.isPending} onClick={apply}>{t('common.save')}</button>
      </div>
      <p className="mt-2 text-xs text-mute">{t(`ntp.help_${choice}`)}{!serverSide && ` ${t('ntp.client_side')}`}</p>
      {choice === 'custom' && (
        <ul className="mt-2 grid gap-1 sm:grid-cols-2" data-testid={`ntp-custom-${c.channel}`}>
          {catalogue.map((x) => (
            <li key={x.code}>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" data-testid={`ntp-type-${c.channel}-${x.code}`} checked={custom[x.code] === true} onChange={(e) => setCustom({ ...custom, [x.code]: e.target.checked })} />
                {ar ? x.label_ar : x.label_en}
              </label>
            </li>))}
        </ul>
      )}
      {save.isError && <p role="alert" className="mt-2 text-sm text-danger">{errText(save.error, t)}</p>}
    </div>
  );
}

function DueSummary({ s }: { s: DueSummarySettings }) {
  const { t } = useTranslation();
  const toast = useToast();
  const save = useSaveDueSummary();
  const [d, setD] = useState({ enabled: s.enabled, hour: s.hour, scope: s.scope });
  const dirty = d.enabled !== s.enabled || d.hour !== s.hour || d.scope !== s.scope;
  return (
    <div className="space-y-2 rounded-md border border-line p-3" data-testid="ntp-due">
      <h3 className="flex items-center gap-2 font-medium"><CalendarClock size={16} aria-hidden />{t('ntp.due_title')}</h3>
      <p className="text-sm text-mute">{t('ntp.due_note')}</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="ntp-due-enabled" checked={d.enabled} onChange={(e) => setD({ ...d, enabled: e.target.checked })} />{t('ntp.due_enabled')}</label>
      <div className="flex flex-wrap gap-3">
        <label className="text-sm">{t('ntp.due_hour')}
          <select className="input mt-1 block" data-testid="ntp-due-hour" disabled={!d.enabled} value={d.hour} onChange={(e) => setD({ ...d, hour: Number(e.target.value) })}>
            {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{`${String(h).padStart(2, '0')}:00`}</option>)}
          </select>
        </label>
        <label className="text-sm">{t('ntp.due_scope')}
          <select className="input mt-1 block" data-testid="ntp-due-scope" disabled={!d.enabled} value={d.scope} onChange={(e) => setD({ ...d, scope: e.target.value as DueSummarySettings['scope'] })}>
            <option value="assigned">{t('ntp.scope_assigned')}</option>
            <option value="followed">{t('ntp.scope_followed')}</option>
          </select>
        </label>
      </div>
      <button type="button" className="btn btn-accent" data-testid="ntp-due-save" disabled={!dirty || save.isPending}
        onClick={() => save.mutate({ version: s.version, body: d }, { onSuccess: () => toast(t('profile.saved')) })}>{t('common.save')}</button>
      {save.isError && <p role="alert" className="text-sm text-danger">{errText(save.error, t)}</p>}
    </div>
  );
}
